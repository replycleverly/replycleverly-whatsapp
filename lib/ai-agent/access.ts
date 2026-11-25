import "server-only";

import { loadBusinessAccessContext } from "@/lib/business/queries";
import {
  hasTeamAssignment,
  type BusinessAccessContext,
} from "@/lib/business/permissions";
import { validateActiveTeamInOrg, validateRequestedTeamId } from "@/lib/team/validation";

import { AI_AGENT_PERMISSIONS, type AiAgentPermissionSlug } from "./constants";

export type AiAgentEditAccessContext = BusinessAccessContext & {
  teamId: string;
  teamPermissionSlugs: Set<AiAgentPermissionSlug>;
};

/**
 * AI-agent slice of the user's ONE permission set (shared across all their
 * team assignments). Owner and admins hold everything implicitly.
 */
function aiAgentPermissionSlugs(
  access: BusinessAccessContext,
): Set<AiAgentPermissionSlug> {
  if (access.isOrgOwner || access.isAdmin) {
    return new Set(Object.values(AI_AGENT_PERMISSIONS));
  }

  const grantedSlugs: string[] = [...access.permissionSlugs];
  return new Set(
    grantedSlugs.filter((slug): slug is AiAgentPermissionSlug =>
      (Object.values(AI_AGENT_PERMISSIONS) as string[]).includes(slug),
    ),
  );
}

export function canEditAiAgentSettings(ctx: AiAgentEditAccessContext): boolean {
  // Org owner and admins can view and mutate every resource.
  if (ctx.isOrgOwner || ctx.isAdmin) {
    return true;
  }

  if (!hasTeamAssignment(ctx, ctx.teamId)) {
    return false;
  }

  return ctx.teamPermissionSlugs.has(AI_AGENT_PERMISSIONS.EDIT);
}

export async function resolveAiAgentEditAccess(teamId: string): Promise<
  | { ok: true; orgId: string; access: AiAgentEditAccessContext }
  | { ok: false; error: string; denied?: boolean }
> {
  const teamScope = await validateRequestedTeamId(teamId);
  if (!teamScope.ok) {
    return {
      ok: false,
      error: teamScope.error,
      denied: true,
    };
  }

  const activeTeam = await validateActiveTeamInOrg(teamId, teamScope.orgId);
  if (!activeTeam.ok) {
    return { ok: false, error: activeTeam.error };
  }

  const baseAccess = await loadBusinessAccessContext({
    profileUserId: teamScope.profileUserId,
    profileOrgId: teamScope.orgId,
    isOrgLevel: teamScope.isOrgLevel,
    isTeamLevel: !teamScope.isOrgLevel,
  });

  const teamPermissionSlugs = aiAgentPermissionSlugs(baseAccess);

  const access: AiAgentEditAccessContext = {
    ...baseAccess,
    teamId,
    teamPermissionSlugs,
  };

  if (!canEditAiAgentSettings(access)) {
    return {
      ok: false,
      error: "You do not have permission to edit AI Agent settings.",
      denied: true,
    };
  }

  return { ok: true, orgId: teamScope.orgId, access };
}
