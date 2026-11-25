import "server-only";

import { cache } from "react";

import { createClient } from "@/lib/supabase/server";
import { getPresenceEligibleTeamIds } from "@/lib/live-agents/assignment";
import { getProfilePageData } from "@/lib/profile/queries";
import { getInitialDashboardTeamState } from "@/lib/team/queries";
import type { DashboardTeamState } from "@/lib/team/types";

export type DashboardAuthSession = {
  accessToken: string;
  agentId: string;
  email: string;
  displayName: string | null;
  orgId: string | null;
  teamState: DashboardTeamState;
  /**
   * Teams this user may hold a presence websocket for — empty when they are
   * not a live agent at all. The chat worker rejects the handshake for every
   * other team (403), which the browser can only report as close code 1006,
   * so the client has to know up front rather than discover it by failing.
   */
  agentTeamIds: string[];
};

/**
 * Request-deduplicated. The dashboard layout builds the shell from this, and
 * several page-level loaders (e.g. getBusinessFallbackData) ask for it again
 * on the same render.
 *
 * `getSession()` reads the cookie locally rather than calling the Auth API —
 * the token it returns has already been verified by `getProfilePageData()`
 * above, which goes through `getAuthUser()`.
 */
export const getDashboardAuthSession = cache(async function getDashboardAuthSession(): Promise<DashboardAuthSession | null> {
  const profileData = await getProfilePageData();

  if (!profileData || "message" in profileData) {
    return null;
  }

  const supabase = await createClient();
  const {
    data: { session },
  } = await supabase.auth.getSession();

  if (!session?.access_token) {
    return null;
  }

  const [teamState, agentTeamIds] = await Promise.all([
    getInitialDashboardTeamState(profileData),
    getPresenceEligibleTeamIds(profileData.userId),
  ]);

  return {
    accessToken: session.access_token,
    agentId: profileData.userId,
    email: profileData.email,
    displayName: profileData.displayName,
    orgId: profileData.orgId,
    teamState,
    agentTeamIds,
  };
});
