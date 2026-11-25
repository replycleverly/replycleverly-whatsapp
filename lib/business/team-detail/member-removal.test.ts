/**
 * Tests for the member-removal rules — who may remove whom, and from what. No
 * test framework is configured, so this runs directly on Node's type stripping:
 *
 *     node --experimental-strip-types lib/business/team-detail/member-removal.test.ts
 *     npm test
 *
 * Exits non-zero on the first failed assertion.
 */
import assert from "node:assert/strict";

import {
  belongsToTeam,
  canManageMemberRank,
  canRemoveMemberFromOrg,
  canRemoveMemberFromTeam,
  type MemberRemovalActor,
  type MemberRemovalTarget,
} from "./member-removal.ts";

const TEAM_A = "0199b2c1-0000-7000-8000-00000000000a";
const TEAM_B = "0199b2c1-0000-7000-8000-00000000000b";

const OWNER_ID = "0199b2c1-0000-7000-8000-0000000000f0";
const ADMIN_ID = "0199b2c1-0000-7000-8000-0000000000f1";
const MANAGER_ID = "0199b2c1-0000-7000-8000-0000000000f2";
const MEMBER_ID = "0199b2c1-0000-7000-8000-0000000000f3";

/** An ORG-level manager holding both members slugs — the ordinary operator. */
function orgManager(
  overrides: Partial<MemberRemovalActor> = {},
): MemberRemovalActor {
  return {
    userId: MANAGER_ID,
    isOrgOwner: false,
    isAdmin: false,
    canEditMembers: true,
    canAddMembers: true,
    ...overrides,
  };
}

function member(
  overrides: Partial<MemberRemovalTarget> = {},
): MemberRemovalTarget {
  return {
    userId: MEMBER_ID,
    isAdmin: false,
    isOwner: false,
    teamIds: [TEAM_A],
    ...overrides,
  };
}

let passed = 0;
function check(name: string, fn: () => void) {
  fn();
  passed++;
  console.log(`  ✓ ${name}`);
}

console.log("member-removal");

// ── rank rules (mirrors lib/access/rank.ts) ──
check("a manager may act on an ordinary member", () => {
  assert.equal(canManageMemberRank(orgManager(), member()), true);
});

check("nobody acts on their own account", () => {
  const self = member({ userId: MANAGER_ID });
  assert.equal(canManageMemberRank(orgManager(), self), false);
});

check("the org owner is untouchable, even by an admin", () => {
  const owner = member({ userId: OWNER_ID, isOwner: true });
  const admin = orgManager({ isAdmin: true });
  assert.equal(canManageMemberRank(admin, owner), false);
});

check("an admin account is manageable only by the org owner", () => {
  const targetAdmin = member({ userId: ADMIN_ID, isAdmin: true });
  assert.equal(canManageMemberRank(orgManager(), targetAdmin), false);
  assert.equal(
    canManageMemberRank(orgManager({ isOrgOwner: true }), targetAdmin),
    true,
  );
});

check("without members.view/manage nothing is manageable", () => {
  const viewer = orgManager({ canEditMembers: false });
  assert.equal(canManageMemberRank(viewer, member()), false);
});

// ── remove from ONE business ──
check("removable from a business they belong to", () => {
  assert.equal(canRemoveMemberFromTeam(orgManager(), member(), TEAM_A), true);
});

check("NOT removable from a business they do not belong to", () => {
  // The Members list is org-wide, so a row shown while team A is selected may
  // belong only to team B. Offering the action there is what produced
  // "Member not found." from a control that looked live.
  const teamBOnly = member({ teamIds: [TEAM_B] });
  assert.equal(canRemoveMemberFromTeam(orgManager(), teamBOnly, TEAM_A), false);
});

check("NOT removable from a business when they belong to none", () => {
  // The stranded state: every assignment already deleted, still listed
  // org-wide with Scope "No team".
  const stranded = member({ teamIds: [] });
  assert.equal(canRemoveMemberFromTeam(orgManager(), stranded, TEAM_A), false);
});

check("a multi-team member is removable from either business", () => {
  const both = member({ teamIds: [TEAM_A, TEAM_B] });
  assert.equal(canRemoveMemberFromTeam(orgManager(), both, TEAM_A), true);
  assert.equal(canRemoveMemberFromTeam(orgManager(), both, TEAM_B), true);
});

check("rank still wins over membership", () => {
  // Assigned to the team in view, but the owner is never removable.
  const owner = member({ userId: OWNER_ID, isOwner: true, teamIds: [TEAM_A] });
  assert.equal(canRemoveMemberFromTeam(orgManager(), owner, TEAM_A), false);
});

check("belongsToTeam answers membership alone", () => {
  assert.equal(belongsToTeam(member({ teamIds: [TEAM_A] }), TEAM_A), true);
  assert.equal(belongsToTeam(member({ teamIds: [] }), TEAM_A), false);
});

// ── remove from the ORGANIZATION ──
check("org removal needs no assignment at all", () => {
  // This is the way out for a stranded member — the whole point of the action.
  const stranded = member({ teamIds: [] });
  assert.equal(canRemoveMemberFromOrg(orgManager(), stranded), true);
});

check("org removal works for an ORG-level member (never assigned)", () => {
  const orgLevel = member({ teamIds: [] });
  assert.equal(canRemoveMemberFromOrg(orgManager(), orgLevel), true);
});

check("org removal needs the org-scoped members.manage slug", () => {
  // A team-level manager may curate their own business but must never reach
  // across into teams they cannot see.
  const teamManager = orgManager({ canAddMembers: false });
  assert.equal(canRemoveMemberFromOrg(teamManager, member()), false);
  // …and the per-business removal is still open to them.
  assert.equal(canRemoveMemberFromTeam(teamManager, member(), TEAM_A), true);
});

check("org removal still obeys the rank rules", () => {
  const owner = member({ userId: OWNER_ID, isOwner: true });
  const targetAdmin = member({ userId: ADMIN_ID, isAdmin: true });
  const self = member({ userId: MANAGER_ID });

  assert.equal(canRemoveMemberFromOrg(orgManager(), owner), false);
  assert.equal(canRemoveMemberFromOrg(orgManager(), targetAdmin), false);
  assert.equal(canRemoveMemberFromOrg(orgManager(), self), false);
  assert.equal(
    canRemoveMemberFromOrg(orgManager({ isOrgOwner: true }), targetAdmin),
    true,
  );
});

// ── the two accounts removal must never reach ──
check("the org owner can never be removed from the organization", () => {
  // Removal deletes the auth user; the owner's login is the platform team's
  // to manage and nulling organizations.owner_id would break every rank check.
  const owner = member({ userId: OWNER_ID, isOwner: true });
  assert.equal(canRemoveMemberFromOrg(orgManager({ isOrgOwner: true }), owner), false);
  assert.equal(canRemoveMemberFromOrg(orgManager({ isAdmin: true }), owner), false);
});

check("a platform admin can never be removed from the organization", () => {
  // admin_users.auth_id points at the SAME auth.users row, so deleting it
  // would take the platform team's login with it.
  const staff = member({ isPlatformAdmin: true });
  assert.equal(canRemoveMemberFromOrg(orgManager(), staff), false);
  assert.equal(
    canRemoveMemberFromOrg(orgManager({ isOrgOwner: true }), staff),
    false,
    "not even the org owner may delete a platform login",
  );
});

check("a platform admin is still removable from ONE business", () => {
  // That path only deletes an assignment row — no auth user is touched.
  const staff = member({ isPlatformAdmin: true, teamIds: [TEAM_A] });
  assert.equal(canRemoveMemberFromTeam(orgManager(), staff, TEAM_A), true);
});

check("the platform-admin flag defaults to removable when absent", () => {
  // The resolver fails CLOSED, so an unset flag only ever reaches the rule for
  // a member it positively established is not platform staff.
  const ordinary = member();
  assert.equal(ordinary.isPlatformAdmin, undefined);
  assert.equal(canRemoveMemberFromOrg(orgManager(), ordinary), true);
});

// ── the invariant the bug violated ──
check("every member a manager may manage has SOME way out", () => {
  // Before the fix a member with no assignment for the selected team had a
  // live-looking Delete and no working removal at all. Whatever their teams,
  // at least one of the two removals must be available.
  // (The owner and platform staff are the deliberate exceptions, covered above.)
  for (const teamIds of [[], [TEAM_A], [TEAM_B], [TEAM_A, TEAM_B]]) {
    const target = member({ teamIds });
    const actor = orgManager();
    assert.equal(
      canRemoveMemberFromTeam(actor, target, TEAM_A) ||
        canRemoveMemberFromOrg(actor, target),
      true,
      `no removal available for teams ${JSON.stringify(teamIds)}`,
    );
  }
});

console.log(`\n${passed} assertions passed`);
