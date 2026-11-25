import "server-only";

import { BUSINESS_PERMISSIONS, type BusinessPermissionSlug } from "./constants";

/**
 * Access model (RBAC v2):
 *  - Org owner (organizations.owner_id === userId) can view and mutate every
 *    resource — every check short-circuits to true.
 *  - Everyone else is gated purely by permission slugs, granted through their
 *    role (team role via user_team_assignments, org role via
 *    user_profile.global_role_id) and expanded through
 *    permission_slug_hierarchy.
 */
export type BusinessAccessContext = {
  userId: string;
  orgId: string;
  isOrgLevel: boolean;
  isTeamLevel: boolean;
  isOrgOwner: boolean;
  /** Tenant admin rank — holds every permission, like the org owner. */
  isAdmin: boolean;
  /** Teams the user is assigned to (user_team_assignments — the single
   *  source of truth for team membership). */
  assignedTeamIds: Set<string>;
  permissionSlugs: Set<BusinessPermissionSlug>;
};

export function hasPermission(
  ctx: BusinessAccessContext,
  slug: BusinessPermissionSlug,
): boolean {
  if (ctx.isOrgOwner || ctx.isAdmin) {
    return true;
  }

  return ctx.permissionSlugs.has(slug);
}

export function hasViewOrEditPermission(ctx: BusinessAccessContext): boolean {
  return (
    hasPermission(ctx, BUSINESS_PERMISSIONS.VIEW) ||
    hasPermission(ctx, BUSINESS_PERMISSIONS.EDIT)
  );
}

/**
 * Whether the user may operate on the team at the membership level. Owner,
 * admins and ORG-level users span every team; TEAM-level users need a
 * user_team_assignments row (the single source of truth for membership).
 */
export function hasTeamAssignment(
  ctx: BusinessAccessContext,
  teamId: string,
): boolean {
  if (ctx.isOrgOwner || ctx.isAdmin || ctx.isOrgLevel) {
    return true;
  }

  return ctx.assignedTeamIds.has(teamId);
}

export function canAccessBusinessPage(ctx: BusinessAccessContext): boolean {
  return ctx.isOrgOwner || hasViewOrEditPermission(ctx);
}

export function canCreateTeam(ctx: BusinessAccessContext): boolean {
  if (!ctx.isOrgLevel) {
    return false;
  }

  return hasPermission(ctx, BUSINESS_PERMISSIONS.CREATE);
}

/** Org-level only: owner, or settings.manage by slug. */
export function canEditOrganization(ctx: BusinessAccessContext): boolean {
  if (!ctx.isOrgLevel) {
    return false;
  }

  return hasPermission(ctx, BUSINESS_PERMISSIONS.EDIT);
}

export function canViewTeam(
  ctx: BusinessAccessContext,
  teamId: string,
): boolean {
  if (ctx.isOrgOwner || ctx.isAdmin) {
    return true;
  }

  return hasViewOrEditPermission(ctx) && hasTeamAssignment(ctx, teamId);
}

export function canMutateTeam(
  ctx: BusinessAccessContext,
  teamId: string,
): boolean {
  if (ctx.isOrgOwner || ctx.isAdmin) {
    return true;
  }

  return (
    hasPermission(ctx, BUSINESS_PERMISSIONS.EDIT) &&
    hasTeamAssignment(ctx, teamId)
  );
}

/**
 * Whether the user may switch a business on or off (teams.is_active).
 *
 * Permission only — it does NOT encode the "an organization must always keep at
 * least one active business" invariant, which depends on the state of the other
 * rows and is enforced in setBusinessTeamActive (and mirrored in the UI).
 */
export function canToggleTeamActive(
  ctx: BusinessAccessContext,
  teamId: string,
): boolean {
  return canMutateTeam(ctx, teamId);
}

/**
 * Whether the user may flip the business-wide communication channels switch
 * (teams.channels_enabled).
 */
export function canToggleTeamChannels(
  ctx: BusinessAccessContext,
  teamId: string,
): boolean {
  return canMutateTeam(ctx, teamId);
}

export function canDeleteTeam(
  ctx: BusinessAccessContext,
  teamId: string,
  isMaster: boolean,
): boolean {
  if (isMaster) {
    return false;
  }

  return canMutateTeam(ctx, teamId);
}

export function canViewTeamDetail(
  ctx: BusinessAccessContext,
  teamId: string,
): boolean {
  return canViewTeam(ctx, teamId);
}
