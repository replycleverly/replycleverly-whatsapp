import "server-only";

import { and, eq } from "drizzle-orm";

import { getAuthUser } from "@/lib/auth/user";
import { getDb, isDbConfigured } from "@/lib/db";
import { teams, userTeamAssignments } from "@/lib/db/schema";
import { createAdminClient } from "@/lib/supabase/admin";

import {
  ADMIN_SUSPENDED_STATUS,
  TEAM_SUSPENDED_BY_ADMIN_MESSAGE,
} from "./suspension-message";

/**
 * Platform suspension of ONE business — `teams.status = 'SUSPENDED_BY_ADMIN'`.
 *
 * Written ONLY by the separate admin app (same boundary as `app_config`) and
 * read here. It is account lifecycle, owned by the platform: the tenant cannot
 * set it, clear it, or work around it, and it outranks the tenant's own
 * switches (`is_active`, `channels_enabled`).
 *
 * Every runtime lookup that resolves a business already filters on
 * `status = 'ACTIVE'`, so a suspended business simply stops existing for the
 * dashboard, the widget worker and the connected channels. That silence is the
 * point — but silence is not an explanation, so this module also owns the one
 * sentence every refusal shows, from the full-page gate down to a tooltip on a
 * badge the tenant can no longer click.
 *
 * The status value and the customer-facing sentence live in
 * `./suspension-message` (no `server-only`) so client components can show the
 * exact string these server refusals return; both are re-exported here.
 */
export { ADMIN_SUSPENDED_STATUS, TEAM_SUSPENDED_BY_ADMIN_MESSAGE };

export type SuspendedTeamSummary = {
  id: string;
  name: string;
};

/**
 * True when the business exists in this organization and the platform has
 * suspended it. Call this on the FAILURE path of a lookup that already filtered
 * on `status = 'ACTIVE'` — it turns a bare "not found" into the real reason.
 */
export async function isTeamAdminSuspended(
  teamId: string,
  orgId: string,
): Promise<boolean> {
  if (!teamId || !orgId || !isDbConfigured()) {
    return false;
  }

  const db = getDb();

  const [team] = await db
    .select({ id: teams.id })
    .from(teams)
    .where(
      and(
        eq(teams.id, teamId),
        eq(teams.orgId, orgId),
        eq(teams.isDeleted, false),
        eq(teams.status, ADMIN_SUSPENDED_STATUS),
      ),
    )
    .limit(1);

  return Boolean(team);
}

/**
 * The admin-suspended businesses this user would otherwise be working in.
 *
 * ORG-level users span every team; TEAM-level users only ever see the teams
 * they are assigned to (user_team_assignments — the single source of truth),
 * so a suspension elsewhere in the org is none of their business.
 */
export async function listAdminSuspendedTeamsForUser({
  userId,
  orgId,
  isOrgLevel,
}: {
  userId: string;
  orgId: string;
  isOrgLevel: boolean;
}): Promise<SuspendedTeamSummary[]> {
  if (!userId || !orgId || !isDbConfigured()) {
    return [];
  }

  const db = getDb();

  const suspendedConditions = and(
    eq(teams.orgId, orgId),
    eq(teams.isDeleted, false),
    eq(teams.status, ADMIN_SUSPENDED_STATUS),
  );

  if (isOrgLevel) {
    return db
      .select({ id: teams.id, name: teams.name })
      .from(teams)
      .where(suspendedConditions);
  }

  return db
    .select({ id: teams.id, name: teams.name })
    .from(userTeamAssignments)
    .innerJoin(teams, eq(teams.id, userTeamAssignments.teamId))
    .where(and(eq(userTeamAssignments.userId, userId), suspendedConditions));
}

export type AdminSuspendedGateState = {
  /** The suspended businesses this user would otherwise be working in. */
  teams: SuspendedTeamSummary[];
  email: string | null;
};

/**
 * Whether the dashboard should be replaced by the suspension gate: the user has
 * NO business left to work in, and the reason is that the platform suspended
 * the one(s) they had.
 *
 * Returns null in every other case — including a genuinely empty organization
 * (a brand-new owner who has not named a business yet, who gets the create-first
 * gate instead) — so the two look nothing alike to the person signing in.
 *
 * Only called on the paths that already found no active team, so the ordinary
 * dashboard render never pays for it.
 */
export async function getAdminSuspendedGateState(): Promise<AdminSuspendedGateState | null> {
  if (!isDbConfigured()) {
    return null;
  }

  const user = await getAuthUser();
  if (!user) {
    return null;
  }

  const admin = createAdminClient();
  const { data: profile } = await admin
    .from("user_profile")
    .select("id, org_id, user_level")
    .eq("id", user.id)
    .eq("is_active", true)
    .eq("status", "ACTIVE")
    .not("auth_id", "is", null)
    .maybeSingle<{ id: string; org_id: string | null; user_level: string }>();

  if (!profile?.org_id) {
    return null;
  }

  const suspendedTeams = await listAdminSuspendedTeamsForUser({
    userId: profile.id,
    orgId: profile.org_id,
    isOrgLevel: profile.user_level === "ORG",
  });

  if (suspendedTeams.length === 0) {
    return null;
  }

  return { teams: suspendedTeams, email: user.email ?? null };
}
