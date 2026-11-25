import "server-only";

import { getDashboardAuthSession } from "@/lib/auth/queries";

/**
 * Resolve the team (business) the current user is acting on, honoring the
 * team switcher selection and falling back to the user's own team.
 * Returns null when unauthenticated or no team is available.
 */
export async function resolveActiveTeamId(): Promise<string | null> {
  const auth = await getDashboardAuthSession();
  if (!auth) return null;
  return auth.teamState.initialSelectedTeamId ?? null;
}

export async function resolveActiveContext(): Promise<{
  teamId: string;
  orgId: string | null;
  agentId: string;
} | null> {
  const auth = await getDashboardAuthSession();
  if (!auth) return null;
  const teamId = auth.teamState.initialSelectedTeamId ?? null;
  if (!teamId) return null;
  return { teamId, orgId: auth.orgId, agentId: auth.agentId };
}
