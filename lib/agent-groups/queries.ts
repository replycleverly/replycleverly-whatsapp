import "server-only";

import { and, asc, count, eq, inArray } from "drizzle-orm";

import { getDb, isDbConfigured } from "@/lib/db";
import { agentGroupMembers, agentGroups, teams } from "@/lib/db/schema";
import { loadBusinessAccessContext } from "@/lib/business/queries";
import { validateRequestedTeamId } from "@/lib/team/validation";
import { getTeamLabels } from "@/lib/labels/queries";

import { canManageAgentGroups, canViewAgentGroups } from "./permissions";
import type { AgentGroupsPageData, AgentGroupsPageError } from "./types";

/**
 * Agent groups of one business, with active-membership counts. Requires
 * agent_group.view (owner/admin bypass); team-level viewers are limited to
 * their own teams by validateRequestedTeamId.
 */
export async function getAgentGroupsPageData(
  teamId: string,
): Promise<AgentGroupsPageData | AgentGroupsPageError> {
  if (!isDbConfigured()) {
    return { message: "Database is not configured." };
  }

  const teamScope = await validateRequestedTeamId(teamId);
  if (!teamScope.ok) {
    return { message: teamScope.error, denied: true };
  }

  const access = await loadBusinessAccessContext({
    profileUserId: teamScope.profileUserId,
    profileOrgId: teamScope.orgId,
    isOrgLevel: teamScope.isOrgLevel,
    isTeamLevel: !teamScope.isOrgLevel,
  });

  if (!canViewAgentGroups(access)) {
    return {
      message: "You need the Agent Groups permission to view this page.",
      denied: true,
    };
  }

  const db = getDb();

  const [teamRow, groupRows, teamLabels] = await Promise.all([
    db
      .select({ name: teams.name })
      .from(teams)
      .where(eq(teams.id, teamScope.teamId))
      .limit(1),
    db
      .select({
        id: agentGroups.id,
        displayName: agentGroups.displayName,
        channels: agentGroups.channels,
        labelIds: agentGroups.labelIds,
        isActive: agentGroups.isActive,
        createdAt: agentGroups.createdAt,
      })
      .from(agentGroups)
      .where(eq(agentGroups.teamId, teamScope.teamId))
      .orderBy(asc(agentGroups.displayName)),
    getTeamLabels(teamScope.teamId),
  ]);

  // Active memberships per group; may include stale members who are no
  // longer agents — routing already excludes them at the enrolment layer.
  const groupIds = groupRows.map((group) => group.id);
  const countRows = groupIds.length
    ? await db
        .select({
          groupId: agentGroupMembers.agentGroupId,
          memberCount: count(),
        })
        .from(agentGroupMembers)
        .where(
          and(
            inArray(agentGroupMembers.agentGroupId, groupIds),
            eq(agentGroupMembers.isActive, true),
          ),
        )
        .groupBy(agentGroupMembers.agentGroupId)
    : [];
  const countByGroup = new Map(
    countRows.map((row) => [row.groupId, row.memberCount]),
  );

  return {
    teamId: teamScope.teamId,
    teamName: teamRow[0]?.name ?? "this business",
    groups: groupRows.map((group) => ({
      id: group.id,
      displayName: group.displayName,
      channels: group.channels ?? [],
      labelIds: group.labelIds ?? [],
      isActive: group.isActive,
      memberCount: countByGroup.get(group.id) ?? 0,
      createdAt: group.createdAt.toISOString(),
    })),
    labels: teamLabels
      .filter((label) => label.isActive)
      .map((label) => ({ id: label.id, name: label.name, color: label.color })),
    canManage: canManageAgentGroups(access),
  };
}
