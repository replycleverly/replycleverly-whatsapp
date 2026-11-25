import "server-only";

import { and, eq } from "drizzle-orm";
import { cache } from "react";
import { teams } from "@/lib/db/schema";
import { getDb, isDbConfigured } from "@/lib/db";
import { createAdminClient } from "@/lib/supabase/admin";
import { getAuthUser } from "@/lib/auth/user";
import {
  getAssignedActiveTeams,
  getFirstActiveOrgTeam,
  getServerSelectedTeamCookie,
  isActiveOrgTeam,
} from "./queries";
import {
  isTeamAdminSuspended,
  listAdminSuspendedTeamsForUser,
  TEAM_SUSPENDED_BY_ADMIN_MESSAGE,
} from "./suspension";

type AuthenticatedProfile = {
  id: string;
  org_id: string;
  user_level: "ORG" | "TEAM";
};

type ResourceTeamSuccess = {
  ok: true;
  teamId: string;
  orgId: string;
  isOrgLevel: boolean;
  profileUserId: string;
};

type ResourceTeamFailure = {
  ok: false;
  error: string;
};

export type ResourceTeamResult = ResourceTeamSuccess | ResourceTeamFailure;

// React-cached: the combined loads (AI Agent wizard, Knowledge Base) run several
// reads in ONE request, and each re-verifies the same user. One profile query
// per request instead of one per read.
const loadAuthenticatedProfile = cache(async (): Promise<
  AuthenticatedProfile | ResourceTeamFailure
> => {
  if (!isDbConfigured()) {
    return { ok: false, error: "Database is not configured." };
  }

  const user = await getAuthUser();

  if (!user) {
    return { ok: false, error: "You must be signed in." };
  }

  const admin = createAdminClient();
  const { data: profile, error: profileError } = await admin
    .from("user_profile")
    .select("id, org_id, user_level")
    .eq("is_active", true)
    .eq("status", "ACTIVE")
    .eq("id", user.id)
    .not("auth_id", "is", null)
    .maybeSingle<AuthenticatedProfile>();

  if (profileError || !profile?.org_id) {
    return { ok: false, error: "Unable to verify your profile." };
  }

  return profile;
});

function isProfileFailure(
  value: AuthenticatedProfile | ResourceTeamFailure,
): value is ResourceTeamFailure {
  return "ok" in value && value.ok === false;
}

/**
 * Why the user has no business to work in. "None left" and "the platform
 * suspended the one you had" are the same empty result set to every query
 * above, so name the second one wherever it applies — the dashboard layout
 * shows the tenant the same sentence in its full-page gate.
 */
async function noActiveTeamReason(
  profile: AuthenticatedProfile,
  fallback: string,
): Promise<string> {
  const suspended = await listAdminSuspendedTeamsForUser({
    userId: profile.id,
    orgId: profile.org_id,
    isOrgLevel: profile.user_level === "ORG",
  });

  return suspended.length > 0 ? TEAM_SUSPENDED_BY_ADMIN_MESSAGE : fallback;
}

/** Resolves the team id dashboard resources should scope to (server-side). */
export async function resolveResourceTeamId(): Promise<ResourceTeamResult> {
  const profileOrError = await loadAuthenticatedProfile();
  if (isProfileFailure(profileOrError)) {
    return profileOrError;
  }

  const profile = profileOrError;
  const isOrgLevel = profile.user_level === "ORG";

  if (isOrgLevel) {
    const cookieTeamId = await getServerSelectedTeamCookie();
    if (cookieTeamId && (await isActiveOrgTeam(profile.org_id, cookieTeamId))) {
      return {
        ok: true,
        teamId: cookieTeamId,
        orgId: profile.org_id,
        isOrgLevel: true,
        profileUserId: profile.id,
      };
    }

    const firstTeam = await getFirstActiveOrgTeam(profile.org_id);
    if (!firstTeam) {
      return {
        ok: false,
        error: await noActiveTeamReason(profile, "No active teams are available."),
      };
    }

    return {
      ok: true,
      teamId: firstTeam.id,
      orgId: profile.org_id,
      isOrgLevel: true,
      profileUserId: profile.id,
    };
  }

  // Team-level users: membership comes from user_team_assignments (the
  // single source of truth) — a user may belong to several teams, so the
  // selected-team cookie picks among them.
  const assignedTeams = await getAssignedActiveTeams(profile.id, profile.org_id);
  if (assignedTeams.length === 0) {
    return {
      ok: false,
      error: await noActiveTeamReason(
        profile,
        "You are not assigned to any team.",
      ),
    };
  }

  const cookieTeamId = await getServerSelectedTeamCookie();
  const selected =
    (cookieTeamId && assignedTeams.find((team) => team.id === cookieTeamId)) ||
    assignedTeams[0]!;

  return {
    ok: true,
    teamId: selected.id,
    orgId: profile.org_id,
    isOrgLevel: false,
    profileUserId: profile.id,
  };
}

/**
 * Validates a client-provided team id against the authenticated profile.
 * React-cached per (request, team id): reads that run side by side in one
 * request share a single membership check.
 */
export const validateRequestedTeamId = cache(async (
  requestedTeamId: string,
): Promise<ResourceTeamResult> => {
  const profileOrError = await loadAuthenticatedProfile();
  if (isProfileFailure(profileOrError)) {
    return profileOrError;
  }

  const profile = profileOrError;
  const isOrgLevel = profile.user_level === "ORG";

  if (!isOrgLevel) {
    // Team-level users may only access teams they are assigned to
    // (user_team_assignments — possibly several).
    const assignedTeams = await getAssignedActiveTeams(
      profile.id,
      profile.org_id,
    );
    if (!assignedTeams.some((team) => team.id === requestedTeamId)) {
      // A team the user IS assigned to drops out of that list the moment the
      // platform suspends it. Say so rather than implying they lost access.
      if (await isTeamAdminSuspended(requestedTeamId, profile.org_id)) {
        return { ok: false, error: TEAM_SUSPENDED_BY_ADMIN_MESSAGE };
      }

      return {
        ok: false,
        error: "You do not have access to this team.",
      };
    }

    return {
      ok: true,
      teamId: requestedTeamId,
      orgId: profile.org_id,
      isOrgLevel: false,
      profileUserId: profile.id,
    };
  }

  const isValid = await isActiveOrgTeam(profile.org_id, requestedTeamId);
  if (!isValid) {
    if (await isTeamAdminSuspended(requestedTeamId, profile.org_id)) {
      return { ok: false, error: TEAM_SUSPENDED_BY_ADMIN_MESSAGE };
    }

    return {
      ok: false,
      error: "Team not found or not available.",
    };
  }

  return {
    ok: true,
    teamId: requestedTeamId,
    orgId: profile.org_id,
    isOrgLevel: true,
    profileUserId: profile.id,
  };
});

/** Validates team belongs to org, is active, and not deleted. */
export async function validateActiveTeamInOrg(
  teamId: string,
  orgId: string,
): Promise<
  | { ok: true; team: { id: string; isActive: boolean; isMaster: boolean } }
  | { ok: false; error: string }
> {
  const db = getDb();

  const [team] = await db
    .select({
      id: teams.id,
      isActive: teams.isActive,
      isMaster: teams.isMaster,
    })
    .from(teams)
    .where(
      and(
        eq(teams.id, teamId),
        eq(teams.orgId, orgId),
        eq(teams.isActive, true),
        eq(teams.status, "ACTIVE"),
        eq(teams.isDeleted, false),
      ),
    )
    .limit(1);

  if (!team) {
    // The same lookup with the status filter lifted: a business the platform
    // suspended is not "not found", and every mutation that lands here returns
    // the reason the UI is already showing.
    if (await isTeamAdminSuspended(teamId, orgId)) {
      return { ok: false, error: TEAM_SUSPENDED_BY_ADMIN_MESSAGE };
    }

    return { ok: false, error: "Team not found." };
  }

  return { ok: true, team };
}
