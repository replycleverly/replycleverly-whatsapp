/**
 * Who may remove a member, and from what — the pure half of member removal.
 *
 * Kept free of `server-only` and of every DB import so it can be unit tested
 * (lib/business/team-detail/member-removal.test.ts). The wrappers that take a
 * TeamDetailAccessContext live in ./permissions; both the server actions and
 * the row capability flags the UI renders come through here, so the control and
 * the refusal can never disagree about the rule.
 *
 * There are TWO removals, because the Members list is org-wide (it reads
 * user_profile) while a team assignment is not:
 *
 *  - FROM ONE BUSINESS — deletes the member's user_team_assignments row for the
 *    team in view. Only possible when such a row exists; the Members list shows
 *    members of other teams and of none, and offering it on those rows is what
 *    produced "Member not found." from a control that looked live.
 *  - FROM THE ORGANIZATION — every team at once. Needs no assignment at all,
 *    which is what makes it the way out for a member who belongs to no team.
 */

/** The person doing the removing, flattened from their access context. */
export type MemberRemovalActor = {
  userId: string;
  isOrgOwner: boolean;
  isAdmin: boolean;
  /** members.view/manage over this team — `canEditMembersTab`. */
  canEditMembers: boolean;
  /** The org-scoped members.manage slug — `canAddMembers`. ORG-level only. */
  canAddMembers: boolean;
};

/** The account being removed. */
export type MemberRemovalTarget = {
  userId: string;
  /** Tenant admin rank (user_profile.is_admin). */
  isAdmin: boolean;
  /** Org owner (organizations.owner_id) — untouchable from the dashboard. */
  isOwner?: boolean;
  /** Teams they hold an active assignment for (user_team_assignments). */
  teamIds: string[];
  /**
   * This login also staffs the PLATFORM admin app (`admin_users.auth_id` points
   * at the same auth.users row). Removing from the organization deletes that
   * auth user, so it would take the platform team's login with it — only they
   * can end it. Resolved by lib/access/platform-admin.ts, which fails closed.
   */
  isPlatformAdmin?: boolean;
};

/**
 * Mirrors the server rank guard (lib/access/rank.ts): nobody acts on their own
 * account, the org owner is untouchable from the tenant dashboard, and admin
 * accounts are only manageable by the org owner.
 */
export function canManageMemberRank(
  actor: MemberRemovalActor,
  target: MemberRemovalTarget,
): boolean {
  if (target.userId === actor.userId) {
    return false;
  }
  if (target.isOwner) {
    return false;
  }
  if (target.isAdmin && !actor.isOrgOwner) {
    return false;
  }

  return actor.canEditMembers;
}

/** Whether the member actually belongs to the business in view. */
export function belongsToTeam(
  target: MemberRemovalTarget,
  teamId: string,
): boolean {
  return target.teamIds.includes(teamId);
}

/**
 * Remove from ONE business. Rank rules AND a real assignment row for that team
 * — without the second half the action is offered on rows it cannot act on.
 */
export function canRemoveMemberFromTeam(
  actor: MemberRemovalActor,
  target: MemberRemovalTarget,
  teamId: string,
): boolean {
  return canManageMemberRank(actor, target) && belongsToTeam(target, teamId);
}

/**
 * Remove from the ORGANIZATION. Gated like ADDING (the org-scoped
 * members.manage slug, which only ORG-level users can hold): ending someone's
 * membership of the whole account is the same weight of decision as creating
 * it, and a team-level manager must never reach across into teams they cannot
 * see.
 *
 * Two accounts are never removable from the tenant dashboard, because removal
 * DELETES the Supabase auth user and neither login can be rebuilt from here:
 * the org owner (caught by the rank rules — `isOwner`) and anyone who also
 * staffs the platform admin app (`isPlatformAdmin`).
 */
export function canRemoveMemberFromOrg(
  actor: MemberRemovalActor,
  target: MemberRemovalTarget,
): boolean {
  if (target.isPlatformAdmin) {
    return false;
  }

  return actor.canAddMembers && canManageMemberRank(actor, target);
}
