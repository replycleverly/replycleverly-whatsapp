import "server-only";

import {
  type BusinessAccessContext,
  hasTeamAssignment,
} from "../permissions";
import {
  TEAM_DETAIL_PERMISSIONS,
  type TeamDetailPermissionSlug,
} from "./constants";
import { MEMBERS_MANAGE_SLUG } from "./permission-catalog";
import {
  canManageMemberRank,
  canRemoveMemberFromOrg as canRemoveMemberFromOrgRule,
  canRemoveMemberFromTeam as canRemoveMemberFromTeamRule,
  type MemberRemovalTarget,
} from "./member-removal";

/**
 * Access model (RBAC v2): the org owner can view and mutate everything;
 * everyone else is gated purely by permission slugs held for this team.
 */
export type TeamDetailAccessContext = BusinessAccessContext & {
  teamId: string;
  teamPermissionSlugs: Set<TeamDetailPermissionSlug>;
};

export function hasTeamDetailPermission(
  ctx: TeamDetailAccessContext,
  slug: TeamDetailPermissionSlug,
): boolean {
  if (ctx.isOrgOwner || ctx.isAdmin) {
    return true;
  }

  return ctx.teamPermissionSlugs.has(slug);
}

export function canAccessTeamDetailPage(ctx: TeamDetailAccessContext): boolean {
  if (ctx.isOrgOwner || ctx.isAdmin) {
    return true;
  }

  if (!hasTeamAssignment(ctx, ctx.teamId)) {
    return false;
  }

  return (
    canViewOverviewTab(ctx) ||
    canViewMembersTab(ctx) ||
    canViewRolesTab(ctx) ||
    canViewBrandingTab(ctx) ||
    canViewSsoTab(ctx)
  );
}

export function canViewOverviewTab(ctx: TeamDetailAccessContext): boolean {
  return (
    hasTeamDetailPermission(ctx, TEAM_DETAIL_PERMISSIONS.VIEW_BUSINESS) ||
    hasTeamDetailPermission(ctx, TEAM_DETAIL_PERMISSIONS.EDIT_BUSINESS)
  );
}

export function canEditOverviewTab(ctx: TeamDetailAccessContext): boolean {
  return hasTeamDetailPermission(ctx, TEAM_DETAIL_PERMISSIONS.EDIT_BUSINESS);
}

export function canViewMembersTab(ctx: TeamDetailAccessContext): boolean {
  return (
    hasTeamDetailPermission(ctx, TEAM_DETAIL_PERMISSIONS.VIEW_MEMBERS) ||
    hasTeamDetailPermission(ctx, TEAM_DETAIL_PERMISSIONS.EDIT_MEMBERS)
  );
}

export function canEditMembersTab(ctx: TeamDetailAccessContext): boolean {
  return hasTeamDetailPermission(ctx, TEAM_DETAIL_PERMISSIONS.EDIT_MEMBERS);
}

/**
 * ADDING organization members requires the dedicated members.manage slug
 * (permission_slugs.allowed_scope = 'ORG'): only ORG-level users can hold it,
 * so team-level users can never add members. Owner and admins hold it
 * implicitly.
 */
export function canAddMembers(ctx: TeamDetailAccessContext): boolean {
  if (ctx.isOrgOwner || ctx.isAdmin) {
    return true;
  }

  return (
    ctx.isOrgLevel && (ctx.permissionSlugs as Set<string>).has(MEMBERS_MANAGE_SLUG)
  );
}

export function canViewRolesTab(ctx: TeamDetailAccessContext): boolean {
  return (
    hasTeamDetailPermission(ctx, TEAM_DETAIL_PERMISSIONS.VIEW_ROLES) ||
    hasTeamDetailPermission(ctx, TEAM_DETAIL_PERMISSIONS.EDIT_ROLES)
  );
}

export function canEditRolesTab(ctx: TeamDetailAccessContext): boolean {
  return hasTeamDetailPermission(ctx, TEAM_DETAIL_PERMISSIONS.EDIT_ROLES);
}

/**
 * Per-member admin flags were removed with RBAC v2; only the org owner may
 * use legacy admin-assignment surfaces (which now no-op).
 */
export function canAssignTeamAdmin(ctx: TeamDetailAccessContext): boolean {
  return ctx.isOrgOwner;
}

/** Org-level profile: team_id is null and org_id is set. */
export function isOrgLevelUser(ctx: TeamDetailAccessContext): boolean {
  return ctx.isOrgLevel;
}

export function canViewBrandingTab(ctx: TeamDetailAccessContext): boolean {
  if (ctx.isOrgOwner || ctx.isAdmin) {
    return true;
  }

  if (!hasTeamAssignment(ctx, ctx.teamId)) {
    return false;
  }

  return (
    hasTeamDetailPermission(ctx, TEAM_DETAIL_PERMISSIONS.VIEW_BRANDING) ||
    hasTeamDetailPermission(ctx, TEAM_DETAIL_PERMISSIONS.EDIT_BRANDING)
  );
}

/**
 * Org-level users with owner or settings.manage.
 * Plan allowance is checked separately at mutation time.
 */
export function canEditBranding(ctx: TeamDetailAccessContext): boolean {
  if (ctx.isOrgOwner || ctx.isAdmin) {
    return true;
  }

  if (!isOrgLevelUser(ctx)) {
    return false;
  }

  if (!hasTeamAssignment(ctx, ctx.teamId)) {
    return false;
  }

  return hasTeamDetailPermission(ctx, TEAM_DETAIL_PERMISSIONS.EDIT_BRANDING);
}

export function canToggleBranding(ctx: TeamDetailAccessContext): boolean {
  return canEditBranding(ctx);
}

export function canViewSsoTab(ctx: TeamDetailAccessContext): boolean {
  if (ctx.isOrgOwner || ctx.isAdmin) {
    return true;
  }

  if (!hasTeamAssignment(ctx, ctx.teamId)) {
    return false;
  }

  return (
    hasTeamDetailPermission(ctx, TEAM_DETAIL_PERMISSIONS.VIEW_SSO) ||
    hasTeamDetailPermission(ctx, TEAM_DETAIL_PERMISSIONS.EDIT_SSO)
  );
}

/** Org-level users with owner or settings.manage. */
export function canEnableSso(ctx: TeamDetailAccessContext): boolean {
  if (ctx.isOrgOwner || ctx.isAdmin) {
    return true;
  }

  if (!isOrgLevelUser(ctx)) {
    return false;
  }

  if (!hasTeamAssignment(ctx, ctx.teamId)) {
    return false;
  }

  return hasTeamDetailPermission(ctx, TEAM_DETAIL_PERMISSIONS.EDIT_SSO);
}

export function canMutateSso(ctx: TeamDetailAccessContext): boolean {
  if (ctx.isOrgOwner || ctx.isAdmin) {
    return true;
  }

  if (!hasTeamAssignment(ctx, ctx.teamId)) {
    return false;
  }

  return hasTeamDetailPermission(ctx, TEAM_DETAIL_PERMISSIONS.EDIT_SSO);
}

/**
 * Mirrors the server rank guard (lib/access/rank.ts): nobody acts on their own
 * account, the org owner is untouchable from the tenant dashboard, and admin
 * accounts are only manageable by the org owner.
 */
function canManageRankedMember(
  ctx: TeamDetailAccessContext,
  member: { isAdmin: boolean; userId: string; isOwner?: boolean },
): boolean {
  return canManageMemberRank(actorOf(ctx), targetOf(member));
}

/** Flatten an access context into the pure rule's actor. */
function actorOf(ctx: TeamDetailAccessContext) {
  return {
    userId: ctx.userId,
    isOrgOwner: ctx.isOrgOwner,
    isAdmin: ctx.isAdmin,
    canEditMembers: canEditMembersTab(ctx),
    canAddMembers: canAddMembers(ctx),
  };
}

/** Flatten a member row into the pure rule's target. */
function targetOf(member: {
  isAdmin: boolean;
  userId: string;
  isOwner?: boolean;
  teamIds?: string[];
  isPlatformAdmin?: boolean;
}): MemberRemovalTarget {
  return {
    userId: member.userId,
    isAdmin: member.isAdmin,
    isOwner: member.isOwner,
    teamIds: member.teamIds ?? [],
    isPlatformAdmin: member.isPlatformAdmin,
  };
}

export function canEditMember(
  ctx: TeamDetailAccessContext,
  member: { isAdmin: boolean; userId: string; isOwner?: boolean },
): boolean {
  return canManageRankedMember(ctx, member);
}

/**
 * Remove a member from ONE business — deletes their user_team_assignments row
 * for the team in view. Rank rules only; the caller must additionally check
 * that the member actually holds an assignment for that team, since a member
 * the Members list shows may belong to other teams entirely (or to none).
 */
export function canRemoveMember(
  ctx: TeamDetailAccessContext,
  member: { isAdmin: boolean; userId: string; isOwner?: boolean },
): boolean {
  return canManageRankedMember(ctx, member);
}

/**
 * Remove from the business in view: the rank rules AND a real assignment row
 * for that team. This is what the row's control is gated on, so it can never be
 * offered where the server would answer "not a member of this business".
 */
export function canRemoveMemberFromTeam(
  ctx: TeamDetailAccessContext,
  member: {
    isAdmin: boolean;
    userId: string;
    isOwner?: boolean;
    teamIds: string[];
  },
  teamId: string,
): boolean {
  return canRemoveMemberFromTeamRule(actorOf(ctx), targetOf(member), teamId);
}

/**
 * Remove a member from the ORGANIZATION — every team at once, agent duty
 * cleared, account deactivated. The Members list is org-wide, so its delete is
 * org-wide too; the per-team removal lives on the Agents page and on the
 * member's own row when they belong to the team in view.
 *
 * Gated like ADDING (canAddMembers): the dedicated org-scoped members.manage
 * slug, which only ORG-level users can hold. Ending someone's membership of the
 * whole organization is the same weight of decision as creating it, and a
 * team-level manager must never reach across into teams they cannot see.
 */
export function canRemoveMemberFromOrg(
  ctx: TeamDetailAccessContext,
  member: {
    isAdmin: boolean;
    userId: string;
    isOwner?: boolean;
    /** Also staffs the platform admin app — never removable from here. */
    isPlatformAdmin?: boolean;
  },
): boolean {
  return canRemoveMemberFromOrgRule(actorOf(ctx), targetOf(member));
}

export function buildTeamDetailCapabilities(
  ctx: TeamDetailAccessContext,
): {
  canViewOverview: boolean;
  canEditOverview: boolean;
  canViewBranding: boolean;
  canEditBranding: boolean;
  canToggleBranding: boolean;
  canViewSso: boolean;
  canEnableSso: boolean;
  canMutateSso: boolean;
  canViewMembers: boolean;
  canEditMembers: boolean;
  canViewRoles: boolean;
  canEditRoles: boolean;
  canAssignTeamAdmin: boolean;
  visibleTabs: {
    overview: boolean;
    members: boolean;
    roles: boolean;
    sso: boolean;
    branding: boolean;
  };
} {
  const overview = canViewOverviewTab(ctx);
  const members = canViewMembersTab(ctx);
  const roles = canViewRolesTab(ctx);
  const branding = canViewBrandingTab(ctx);
  const sso = canViewSsoTab(ctx);

  return {
    canViewOverview: overview,
    canEditOverview: canEditOverviewTab(ctx),
    canViewBranding: branding,
    canEditBranding: canEditBranding(ctx),
    canToggleBranding: canToggleBranding(ctx),
    canViewSso: sso,
    canEnableSso: canEnableSso(ctx),
    canMutateSso: canMutateSso(ctx),
    canViewMembers: members,
    canEditMembers: canEditMembersTab(ctx),
    canViewRoles: roles,
    canEditRoles: canEditRolesTab(ctx),
    canAssignTeamAdmin: canAssignTeamAdmin(ctx),
    visibleTabs: {
      overview,
      members,
      roles,
      sso,
      branding,
    },
  };
}
