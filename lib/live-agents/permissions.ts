import "server-only";

import type { BusinessAccessContext } from "@/lib/business/permissions";

/**
 * Dedicated permissions for the Live Agents page (permission_slugs, scope
 * BOTH — grantable to org-level and team-level members; team-level holders
 * are limited to their own teams by the team-resolution layer).
 */
export const LIVE_AGENT_PERMISSIONS = {
  VIEW: "live_agent.view",
  MANAGE: "live_agent.manage",
} as const;

/** Open the page / see the roster. Owner and admins hold it implicitly. */
export function canViewLiveAgents(ctx: BusinessAccessContext): boolean {
  if (ctx.isOrgOwner || ctx.isAdmin) {
    return true;
  }
  // manage implies view via the slug hierarchy, but check both defensively.
  const slugs = ctx.permissionSlugs as Set<string>;
  return (
    slugs.has(LIVE_AGENT_PERMISSIONS.VIEW) ||
    slugs.has(LIVE_AGENT_PERMISSIONS.MANAGE)
  );
}

/** Mutate the page: enable/disable agents, capacity, block, others' presence. */
export function canManageLiveAgents(ctx: BusinessAccessContext): boolean {
  if (ctx.isOrgOwner || ctx.isAdmin) {
    return true;
  }
  return (ctx.permissionSlugs as Set<string>).has(
    LIVE_AGENT_PERMISSIONS.MANAGE,
  );
}
