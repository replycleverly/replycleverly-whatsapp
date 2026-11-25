"use server";

import { revalidatePath } from "next/cache";
import { and, asc, eq, inArray, isNotNull, or } from "drizzle-orm";
import { z } from "zod";

import { getDb, isDbConfigured } from "@/lib/db";
import {
  agentGroupMembers,
  agentGroups,
  conversationLabels,
  userProfile,
  userTeamAssignments,
} from "@/lib/db/schema";
import { loadBusinessAccessContext } from "@/lib/business/queries";
import { validateRequestedTeamId } from "@/lib/team/validation";
import { logAudit } from "@/lib/audit/log";

import { canManageAgentGroups } from "./permissions";
import { ROUTING_CHANNEL_KEYS } from "./channels";
import type {
  AgentGroupMembersData,
  AgentGroupMutationResult,
} from "./types";
import { getAgentGroupsPageData } from "./queries";

const AGENT_GROUPS_PATH = "/dashboard/settings/agent-groups";

/**
 * Agent Groups is temporarily disabled. The sidebar entry is hidden
 * (lib/dashboard/navigation.ts) and the route redirects to Profile, but Server
 * Actions stay callable by their action id once they have shipped — so every
 * exported action below refuses while this is false.
 *
 * Flip to true to re-enable (and restore the page + nav entry).
 */
const AGENT_GROUPS_ENABLED = false;

const DISABLED_MESSAGE = "Agent Groups is currently unavailable.";

const groupFormSchema = z.object({
  displayName: z
    .string()
    .trim()
    .min(1, "Group name is required.")
    .max(80, "Group name must be 80 characters or fewer."),
  // Routing criteria; both empty = manual-only group.
  channels: z.array(z.string()).max(30).default([]),
  labelIds: z.array(z.uuid()).max(100).default([]),
});

/**
 * Sanitize routing criteria: channels against the catalog, labels against
 * the team's active labels.
 */
async function sanitizeCriteria(
  teamId: string,
  input: { channels: string[]; labelIds: string[] },
): Promise<{ channels: string[]; labelIds: string[] }> {
  const channels = [...new Set(input.channels)].filter((key) =>
    ROUTING_CHANNEL_KEYS.has(key),
  );

  const requestedLabels = [...new Set(input.labelIds)];
  let labelIds: string[] = [];
  if (requestedLabels.length > 0) {
    const db = getDb();
    const rows = await db
      .select({ id: conversationLabels.id })
      .from(conversationLabels)
      .where(
        and(
          eq(conversationLabels.teamId, teamId),
          eq(conversationLabels.isDeleted, false),
          inArray(conversationLabels.id, requestedLabels),
        ),
      );
    labelIds = rows.map((row) => row.id);
  }

  return { channels, labelIds };
}

const groupMembersSchema = z.object({
  userIds: z.array(z.uuid()).max(500).default([]),
});

export async function fetchAgentGroupsPageData(teamId: string) {
  if (!AGENT_GROUPS_ENABLED) {
    return { message: DISABLED_MESSAGE, denied: true };
  }
  return getAgentGroupsPageData(teamId);
}

type GroupContext = {
  teamId: string;
  orgId: string;
  selfId: string;
};

/** Shared gate for every mutation: agent_group.manage on this team. */
async function resolveManageContext(
  teamId: string,
): Promise<GroupContext | AgentGroupMutationResult> {
  if (!AGENT_GROUPS_ENABLED) {
    return { error: DISABLED_MESSAGE };
  }

  if (!isDbConfigured()) {
    return { error: "Database is not configured." };
  }

  const teamScope = await validateRequestedTeamId(teamId);
  if (!teamScope.ok) {
    return { error: teamScope.error };
  }

  const access = await loadBusinessAccessContext({
    profileUserId: teamScope.profileUserId,
    profileOrgId: teamScope.orgId,
    isOrgLevel: teamScope.isOrgLevel,
    isTeamLevel: !teamScope.isOrgLevel,
  });

  if (!canManageAgentGroups(access)) {
    return { error: "You do not have permission to manage agent groups." };
  }

  return {
    teamId: teamScope.teamId,
    orgId: teamScope.orgId,
    selfId: access.userId,
  };
}

function isMutationError(
  value: GroupContext | AgentGroupMutationResult,
): value is AgentGroupMutationResult {
  return "error" in value;
}

/** The group must belong to the team the caller is operating on. */
async function findGroupInTeam(teamId: string, groupId: string) {
  const db = getDb();
  const [group] = await db
    .select({
      id: agentGroups.id,
      displayName: agentGroups.displayName,
      isActive: agentGroups.isActive,
    })
    .from(agentGroups)
    .where(and(eq(agentGroups.id, groupId), eq(agentGroups.teamId, teamId)))
    .limit(1);
  return group ?? null;
}

function isUniqueViolation(error: unknown): boolean {
  if (typeof error !== "object" || error === null) {
    return false;
  }
  // Drizzle wraps the driver error; the Postgres code may sit on `cause`.
  const direct = (error as { code?: string }).code;
  const nested = (error as { cause?: { code?: string } }).cause?.code;
  return direct === "23505" || nested === "23505";
}

export async function createAgentGroup(
  teamId: string,
  input: unknown,
): Promise<AgentGroupMutationResult> {
  const ctx = await resolveManageContext(teamId);
  if (isMutationError(ctx)) return ctx;

  const parsed = groupFormSchema.safeParse(input);
  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message ?? "Invalid input." };
  }

  const criteria = await sanitizeCriteria(ctx.teamId, parsed.data);

  try {
    const db = getDb();
    await db.insert(agentGroups).values({
      teamId: ctx.teamId,
      displayName: parsed.data.displayName,
      channels: criteria.channels,
      labelIds: criteria.labelIds,
    });
  } catch (error) {
    if (isUniqueViolation(error)) {
      return { error: "A group with this name already exists." };
    }
    console.error("[agent-groups] createAgentGroup failed", error);
    return { error: "Failed to create the group." };
  }

  await logAudit({
    teamId: ctx.teamId,
    orgId: ctx.orgId,
    actorId: ctx.selfId,
    action: "agent_group.created",
    label: "Agent group created",
    category: "Live Agents",
    detail: parsed.data.displayName,
  });

  revalidatePath(AGENT_GROUPS_PATH);
  return { success: "Group created." };
}

export async function updateAgentGroup(
  teamId: string,
  groupId: string,
  input: unknown,
): Promise<AgentGroupMutationResult> {
  const ctx = await resolveManageContext(teamId);
  if (isMutationError(ctx)) return ctx;

  const parsed = groupFormSchema.safeParse(input);
  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message ?? "Invalid input." };
  }

  const group = await findGroupInTeam(ctx.teamId, groupId);
  if (!group) {
    return { error: "Group not found." };
  }

  const criteria = await sanitizeCriteria(ctx.teamId, parsed.data);

  try {
    const db = getDb();
    await db
      .update(agentGroups)
      .set({
        displayName: parsed.data.displayName,
        channels: criteria.channels,
        labelIds: criteria.labelIds,
        updatedAt: new Date(),
      })
      .where(eq(agentGroups.id, group.id));
  } catch (error) {
    if (isUniqueViolation(error)) {
      return { error: "A group with this name already exists." };
    }
    console.error("[agent-groups] updateAgentGroup failed", error);
    return { error: "Failed to update the group." };
  }

  revalidatePath(AGENT_GROUPS_PATH);
  return { success: "Group updated." };
}

/**
 * Activate/deactivate a whole pool. The chat worker only routes group
 * escalations through active groups, so deactivating pauses the pool without
 * losing its membership.
 */
export async function setAgentGroupActive(
  teamId: string,
  groupId: string,
  active: boolean,
): Promise<AgentGroupMutationResult> {
  const ctx = await resolveManageContext(teamId);
  if (isMutationError(ctx)) return ctx;

  const group = await findGroupInTeam(ctx.teamId, groupId);
  if (!group) {
    return { error: "Group not found." };
  }

  const db = getDb();
  await db
    .update(agentGroups)
    .set({ isActive: active, updatedAt: new Date() })
    .where(eq(agentGroups.id, group.id));

  revalidatePath(AGENT_GROUPS_PATH);
  return { success: active ? "Group activated." : "Group deactivated." };
}

export async function deleteAgentGroup(
  teamId: string,
  groupId: string,
): Promise<AgentGroupMutationResult> {
  const ctx = await resolveManageContext(teamId);
  if (isMutationError(ctx)) return ctx;

  const group = await findGroupInTeam(ctx.teamId, groupId);
  if (!group) {
    return { error: "Group not found." };
  }

  // Memberships cascade with the group (FK on agent_group_id).
  const db = getDb();
  await db.delete(agentGroups).where(eq(agentGroups.id, group.id));

  await logAudit({
    teamId: ctx.teamId,
    orgId: ctx.orgId,
    actorId: ctx.selfId,
    action: "agent_group.deleted",
    label: "Agent group deleted",
    category: "Live Agents",
    detail: group.displayName,
  });

  revalidatePath(AGENT_GROUPS_PATH);
  return { success: "Group deleted." };
}

/**
 * Membership data for the manage-members dialog: the team's CURRENT agents
 * as candidates (enrolled via user_team_assignments.is_agent, or ORG-level
 * agents), the group's active member ids, and how many active members are
 * stale (no longer agents — routing already excludes them; saving the
 * dialog deactivates them).
 */
export async function fetchAgentGroupMembers(
  teamId: string,
  groupId: string,
): Promise<{ data: AgentGroupMembersData } | { error: string }> {
  const ctx = await resolveManageContext(teamId);
  if (isMutationError(ctx)) return { error: ctx.error ?? "Not allowed." };

  const group = await findGroupInTeam(ctx.teamId, groupId);
  if (!group) {
    return { error: "Group not found." };
  }

  const db = getDb();
  const [candidates, memberRows] = await Promise.all([
    db
      .select({
        userId: userProfile.id,
        displayName: userProfile.displayName,
        email: userProfile.emailId,
      })
      .from(userProfile)
      .leftJoin(
        userTeamAssignments,
        and(
          eq(userTeamAssignments.userId, userProfile.id),
          eq(userTeamAssignments.teamId, ctx.teamId),
        ),
      )
      .where(
        and(
          eq(userProfile.orgId, ctx.orgId),
          eq(userProfile.isActive, true),
          isNotNull(userProfile.agentRole),
          or(
            eq(userTeamAssignments.isAgent, true),
            eq(userProfile.userLevel, "ORG"),
          ),
        ),
      )
      .orderBy(asc(userProfile.displayName), asc(userProfile.emailId)),
    db
      .select({ userId: agentGroupMembers.userId })
      .from(agentGroupMembers)
      .where(
        and(
          eq(agentGroupMembers.agentGroupId, group.id),
          eq(agentGroupMembers.isActive, true),
        ),
      ),
  ]);

  const candidateIds = new Set(candidates.map((row) => row.userId));
  const activeMemberIds = memberRows.map((row) => row.userId);
  const staleMemberCount = activeMemberIds.filter(
    (id) => !candidateIds.has(id),
  ).length;

  return {
    data: {
      groupId: group.id,
      groupName: group.displayName,
      candidates,
      activeMemberIds,
      staleMemberCount,
    },
  };
}

/**
 * Sync the group's roster to exactly the selected agents: selected ids are
 * inserted/reactivated, everything else (including stale non-agents) is
 * soft-deactivated. Only current agents of the team may be selected.
 */
export async function setAgentGroupMembers(
  teamId: string,
  groupId: string,
  input: unknown,
): Promise<AgentGroupMutationResult> {
  const ctx = await resolveManageContext(teamId);
  if (isMutationError(ctx)) return ctx;

  const parsed = groupMembersSchema.safeParse(input);
  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message ?? "Invalid input." };
  }

  const group = await findGroupInTeam(ctx.teamId, groupId);
  if (!group) {
    return { error: "Group not found." };
  }

  const membersData = await fetchAgentGroupMembers(teamId, groupId);
  if ("error" in membersData) {
    return { error: membersData.error };
  }

  const candidateIds = new Set(
    membersData.data.candidates.map((row) => row.userId),
  );
  const selected = [...new Set(parsed.data.userIds)].filter((id) =>
    candidateIds.has(id),
  );

  try {
    const db = getDb();
    await db.transaction(async (tx) => {
      // Deactivate everything (including stale non-agents), then reactivate
      // exactly the selection below.
      await tx
        .update(agentGroupMembers)
        .set({ isActive: false, updatedAt: new Date() })
        .where(eq(agentGroupMembers.agentGroupId, group.id));

      for (const userId of selected) {
        await tx
          .insert(agentGroupMembers)
          .values({
            teamId: ctx.teamId,
            agentGroupId: group.id,
            userId,
            isActive: true,
          })
          .onConflictDoUpdate({
            target: [
              agentGroupMembers.teamId,
              agentGroupMembers.agentGroupId,
              agentGroupMembers.userId,
            ],
            set: { isActive: true, updatedAt: new Date() },
          });
      }
    });
  } catch (error) {
    console.error("[agent-groups] setAgentGroupMembers failed", error);
    return { error: "Failed to update the group members." };
  }

  await logAudit({
    teamId: ctx.teamId,
    orgId: ctx.orgId,
    actorId: ctx.selfId,
    action: "agent_group.members_updated",
    label: "Agent group members updated",
    category: "Live Agents",
    detail: group.displayName,
    metadata: { groupId: group.id, memberCount: selected.length },
  });

  revalidatePath(AGENT_GROUPS_PATH);
  return { success: "Group members updated." };
}
