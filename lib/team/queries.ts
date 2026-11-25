import "server-only";

import { and, asc, eq } from "drizzle-orm";
import { cookies } from "next/headers";
import { cache } from "react";

import { teams, userTeamAssignments } from "@/lib/db/schema";
import { getDb, isDbConfigured } from "@/lib/db";
import type { ProfilePageData } from "@/lib/profile/types";
import { UserLevel } from "@/lib/constants";

import { RC_SELECTED_TEAM_COOKIE } from "./selected-team-cookie";
import type { DashboardTeamState, TeamSummary } from "./types";

const activeTeamConditions = (orgId: string) =>
  and(
    eq(teams.orgId, orgId),
    eq(teams.isActive, true),
    eq(teams.status, "ACTIVE"),
    eq(teams.isDeleted, false),
  );

/** Request-deduplicated: the layout's team state and page loaders share it. */
export const getActiveOrgTeams = cache(async function getActiveOrgTeams(
  orgId: string,
): Promise<TeamSummary[]> {
  const db = getDb();

  return db
    .select({
      id: teams.id,
      name: teams.name,
    })
    .from(teams)
    .where(activeTeamConditions(orgId))
    .orderBy(asc(teams.name));
});

export async function getFirstActiveOrgTeam(
  orgId: string,
): Promise<TeamSummary | null> {
  const db = getDb();

  const [team] = await db
    .select({
      id: teams.id,
      name: teams.name,
    })
    .from(teams)
    .where(activeTeamConditions(orgId))
    .orderBy(asc(teams.name))
    .limit(1);

  return team ?? null;
}

/**
 * Active teams the user is assigned to (user_team_assignments — the single
 * source of truth for team membership). Drives team resolution and the team
 * selector for TEAM-level users, who may belong to several teams.
 */
/**
 * Request-deduplicated: the profile loader, the team-state builder and the
 * business page each ask for the same user's teams on one render.
 */
export const getAssignedActiveTeams = cache(async function getAssignedActiveTeams(
  userId: string,
  orgId: string,
): Promise<TeamSummary[]> {
  const db = getDb();

  return db
    .select({
      id: teams.id,
      name: teams.name,
    })
    .from(userTeamAssignments)
    .innerJoin(teams, eq(teams.id, userTeamAssignments.teamId))
    .where(
      and(eq(userTeamAssignments.userId, userId), activeTeamConditions(orgId)),
    )
    .orderBy(asc(teams.name));
});

export async function isActiveOrgTeam(
  orgId: string,
  teamId: string,
): Promise<boolean> {
  const db = getDb();

  const [team] = await db
    .select({ id: teams.id })
    .from(teams)
    .where(and(activeTeamConditions(orgId), eq(teams.id, teamId)))
    .limit(1);

  return Boolean(team);
}

export async function getServerSelectedTeamCookie(): Promise<string | null> {
  const cookieStore = await cookies();
  const value = cookieStore.get(RC_SELECTED_TEAM_COOKIE)?.value?.trim();
  return value && value.length > 0 ? value : null;
}

function resolveSelectedTeamId(
  teamsList: TeamSummary[],
  cookieTeamId: string | null,
): string | null {
  if (teamsList.length === 0) {
    return null;
  }

  if (
    cookieTeamId &&
    teamsList.some((team) => team.id === cookieTeamId)
  ) {
    return cookieTeamId;
  }

  return teamsList[0]?.id ?? null;
}

export async function getInitialDashboardTeamState(
  profile: Pick<ProfilePageData, "userId" | "orgId" | "userLevel">,
): Promise<DashboardTeamState> {
  const isOrgLevel =
    profile.userLevel === UserLevel.ORG && profile.orgId !== null;

  if (!profile.orgId || !isDbConfigured()) {
    return {
      teams: [],
      initialSelectedTeamId: null,
      showTeamSelector: false,
      isOrgLevel,
    };
  }

  // ORG-level users see every active team; TEAM-level users see the teams
  // they are assigned to (user_team_assignments — possibly several).
  const availableTeams = isOrgLevel
    ? await getActiveOrgTeams(profile.orgId)
    : await getAssignedActiveTeams(profile.userId, profile.orgId);

  const cookieTeamId = await getServerSelectedTeamCookie();
  const selectedTeamId = resolveSelectedTeamId(availableTeams, cookieTeamId);

  return {
    teams: availableTeams,
    initialSelectedTeamId: selectedTeamId,
    showTeamSelector: availableTeams.length > 1,
    isOrgLevel,
  };
}
