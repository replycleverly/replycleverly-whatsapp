import "server-only";

import { and, eq, sql } from "drizzle-orm";
import type { User } from "@supabase/supabase-js";

import { getDb } from "@/lib/db";
import { teams, userProfile, userTeamAssignments } from "@/lib/db/schema";
import type { TeamSsoConfig } from "@/lib/business/team-detail/types";

/**
 * True when the authenticated user signed in through SAML SSO. GoTrue stamps SSO
 * logins on app_metadata: `provider` is (or starts with) "sso" and `providers`
 * contains an "sso:<provider_id>" entry. We check both to be resilient across
 * GoTrue versions.
 */
export function isSsoUser(user: User): boolean {
  const provider = user.app_metadata?.provider;
  const providers = (user.app_metadata?.providers as string[] | undefined) ?? [];
  return (
    provider === "sso" ||
    (typeof provider === "string" && provider.startsWith("sso")) ||
    providers.some((p) => typeof p === "string" && p.startsWith("sso"))
  );
}

export function extractEmailDomain(email: string | null | undefined): string | null {
  if (!email) return null;
  const domain = email.split("@")[1]?.trim().toLowerCase();
  return domain && domain.length > 0 ? domain : null;
}

type AutoProvisionTeam = {
  teamId: string;
  orgId: string;
  ssoProviderId: string | null;
  defaultRoleId: string | null;
};

/**
 * Find the active team whose SSO config claims this email domain AND has
 * auto-provisioning turned on. Uses a direct DB connection (bypasses RLS).
 */
async function findAutoProvisionTeamByDomain(
  domain: string,
): Promise<AutoProvisionTeam | null> {
  const db = getDb();

  const [team] = await db
    .select({
      teamId: teams.id,
      orgId: teams.orgId,
      ssoProviderId: teams.ssoProviderId,
      ssoConfig: teams.ssoConfig,
    })
    .from(teams)
    .where(
      and(
        eq(teams.ssoEnabled, true),
        eq(teams.ssoAutoProvision, true),
        eq(teams.isDeleted, false),
        eq(teams.status, "ACTIVE"),
        sql`${teams.ssoConfig} -> 'domains' @> ${JSON.stringify([domain])}::jsonb`,
      ),
    )
    .limit(1);

  if (!team) {
    return null;
  }

  const config = (team.ssoConfig as TeamSsoConfig | null) ?? null;
  return {
    teamId: team.teamId,
    orgId: team.orgId,
    ssoProviderId: team.ssoProviderId,
    defaultRoleId: config?.defaultRoleId ?? null,
  };
}

/**
 * Attach a first-time SSO user to the team that owns their email domain, instead
 * of minting a personal org/team. Creates a user_profile + a team membership at
 * the team's configured default role (null = plain member).
 *
 * Idempotent: returns true if the user already has (or now has) a profile that
 * was handled by the SSO path; returns false when no matching auto-provision
 * team exists, so the caller can decide what to do (it must NOT create a
 * personal org for an SSO user).
 */
export async function provisionSsoUser(user: User): Promise<boolean> {
  const db = getDb();

  // Idempotency — never create duplicates.
  const existing = await db
    .select({ id: userProfile.id })
    .from(userProfile)
    .where(eq(userProfile.id, user.id))
    .limit(1);
  if (existing.length > 0) {
    return true;
  }

  const email = user.email ?? null;
  const domain = extractEmailDomain(email);
  if (!domain) {
    return false;
  }

  const team = await findAutoProvisionTeamByDomain(domain);
  if (!team) {
    return false;
  }

  const metadata = user.user_metadata ?? {};
  const displayName =
    (metadata.full_name as string | undefined) ||
    (metadata.name as string | undefined) ||
    (email ? email.split("@")[0] : "User");

  try {
    const [profile] = await db
      .insert(userProfile)
      .values({
        id: user.id,
        authId: user.id,
        emailId: email ?? "",
        orgId: team.orgId,
        displayName,
        authProvider: "sso",
        ssoProviderId: team.ssoProviderId,
        userLevel: "TEAM",
        acceptedAt: new Date(),
      })
      .returning({ id: userProfile.id });

    if (!profile) {
      return false;
    }

    await db.insert(userTeamAssignments).values({
      userId: profile.id,
      teamId: team.teamId,
      roleId: team.defaultRoleId,
    });
  } catch (error) {
    console.error("provisionSsoUser: failed to attach SSO user", error);
    return false;
  }

  return true;
}
