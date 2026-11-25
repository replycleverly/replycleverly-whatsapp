import "server-only";

import type { BusinessAccessContext } from "@/lib/business/permissions";

/**
 * Permissions for the Agent Groups screen (permission_slugs, scope BOTH —
 * grantable to org-level and team-level members; team-level holders are
 * limited to their own teams by the team-resolution layer).
 */
export const AGENT_GROUP_PERMISSIONS = {
  VIEW: "agent_group.view",
  MANAGE: "agent_group.manage",
} as const;

/** Open the page / see groups and members. Owner and admins bypass. */
export function canViewAgentGroups(ctx: BusinessAccessContext): boolean {
  if (ctx.isOrgOwner || ctx.isAdmin) {
    return true;
  }
  // manage implies view via the slug hierarchy, but check both defensively.
  const slugs = ctx.permissionSlugs as Set<string>;
  return (
    slugs.has(AGENT_GROUP_PERMISSIONS.VIEW) ||
    slugs.has(AGENT_GROUP_PERMISSIONS.MANAGE)
  );
}

/** Create/edit/delete groups and manage memberships. */
export function canManageAgentGroups(ctx: BusinessAccessContext): boolean {
  if (ctx.isOrgOwner || ctx.isAdmin) {
    return true;
  }
  return (ctx.permissionSlugs as Set<string>).has(
    AGENT_GROUP_PERMISSIONS.MANAGE,
  );
}
