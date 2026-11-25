import "server-only";

import { and, asc, eq, isNotNull, or, sql } from "drizzle-orm";

import { getDb, isDbConfigured } from "@/lib/db";
import { organizations, teams, userProfile, userTeamAssignments } from "@/lib/db/schema";
import { loadBusinessAccessContext } from "@/lib/business/queries";
import { getTeamDetailAccessContext } from "@/lib/business/team-detail/queries";
import {
  canAddMembers,
  canRemoveMember,
} from "@/lib/business/team-detail/permissions";
import { canManageLiveAgents, canViewLiveAgents } from "./permissions";
import { validateRequestedTeamId } from "@/lib/team/validation";
import { createAdminClient } from "@/lib/supabase/admin";

import { normalizeAvailability } from "./types";
import type {
  AgentAvailability,
  LiveAgentRow,
  LiveAgentStatus,
  LiveAgentsPageData,
  LiveAgentsPageError,
} from "./types";

/**
 * Build a map of auth user id -> blocked (banned) state for the given agent
 * ids. Best-effort: if the admin client / service role is unavailable the map
 * is empty and every agent is treated as not blocked. Supabase exposes the ban
 * via `banned_until`; a far-future value means blocked.
 */
async function getBlockedMap(agentIds: string[]): Promise<Map<string, boolean>> {
  const map = new Map<string, boolean>();
  if (agentIds.length === 0) return map;

  try {
    const admin = createAdminClient();
    await Promise.all(
      agentIds.map(async (id) => {
        const { data } = await admin.auth.admin.getUserById(id);
        const bannedUntil = (data?.user as { banned_until?: string | null } | null)
          ?.banned_until;
        const blocked = Boolean(
          bannedUntil && new Date(bannedUntil).getTime() > Date.now(),
        );
        map.set(id, blocked);
      }),
    );
  } catch (error) {
    console.error("[live-agents] failed to resolve blocked state", error);
  }

  return map;
}

/**
 * Derive the display status badge for an agent row.
 *
 * Reflects the agent's own declared availability, NOT whether they hold a live
 * chat socket. Away (a break) and Offline (left the workspace) are shown apart
 * because they mean different things to a manager reading the roster, though
 * neither is routable; legacy BUSY still reads as "Away".
 */
function deriveStatus(input: {
  isActive: boolean;
  isBlocked: boolean;
  availability: AgentAvailability;
}): LiveAgentStatus {
  if (input.isBlocked) return "blocked";
  if (!input.isActive) return "disabled";
  if (input.availability === "AVAILABLE") return "available";
  return input.availability === "OFFLINE" ? "offline" : "away";
}


/**
 * Load all members who can act as Live Agents for a team, joined with their
 * presence (online/offline, capacity, active chats). Org-level members
 * (team_id null) are also included since they can operate on any team.
 */
export async function getLiveAgentsPageData(
  teamId: string,
): Promise<LiveAgentsPageData | LiveAgentsPageError> {
  if (!isDbConfigured()) {
    return { message: "Database is not configured." };
  }

  const teamScope = await validateRequestedTeamId(teamId);
  if (!teamScope.ok) {
    return { message: teamScope.error, denied: true };
  }

  // The page has its own permission (live_agent.view/manage) — deliberately
  // NOT the team-detail/business-settings gate, so plain agents holding only
  // the Live Agents grant can use it. Team-level users are already limited
  // to their own teams by validateRequestedTeamId above.
  const orgId = teamScope.orgId;
  const access = await loadBusinessAccessContext({
    profileUserId: teamScope.profileUserId,
    profileOrgId: orgId,
    isOrgLevel: teamScope.isOrgLevel,
    isTeamLevel: !teamScope.isOrgLevel,
  });

  if (!canViewLiveAgents(access)) {
    return {
      message: "You need the Live Agents permission to view this page.",
      denied: true,
    };
  }

  const canManage = canManageLiveAgents(access);

  // Adding and removing agents are MEMBERS actions — they create and end
  // accounts' membership of the business, which live_agent.manage must never
  // reach on its own. Resolved through the members context so this page and
  // Settings → Members can never disagree about who may do it. A failure here
  // is not fatal: the roster still renders, minus those two affordances.
  const memberAccess = await getTeamDetailAccessContext(teamScope.teamId);
  const memberCtx = memberAccess.ok ? memberAccess.access : null;

  const db = getDb();

  // Load is derived from open assigned conversations — no stored counter.
  const activeChats = sql<number>`(
    SELECT COUNT(*)::int
    FROM conversations c
    WHERE c.team_id = ${teamScope.teamId}
      AND c.assigned_agent_id = ${userProfile.id}
      AND c.status = 'open'
  )`.as("active_chats");

  const [teamRow, memberRows, orgRow] = await Promise.all([
    db
      .select({
        name: teams.name,
        agentRuntimeConfig: teams.agentRuntimeConfig,
      })
      .from(teams)
      .where(eq(teams.id, teamScope.teamId))
      .limit(1),
    // AGENTS ONLY: members enrolled for this team
    // (user_team_assignments.is_agent) plus ORG-level agents (they serve
    // every team). Non-agent members are not listed — duty is granted via
    // the Members page (Assign teams dialog). "Online" is the declared
    // availability preference (user_profile.agent_availability_status) — the
    // same flag the chat worker's assignment eligibility respects.
    db
      .select({
        memberId: userProfile.id,
        agentId: userProfile.id,
        memberActive: userProfile.isActive,
        agentRole: userProfile.agentRole,
        memberIsAdmin: userProfile.isAdmin,
        userLevel: userProfile.userLevel,
        assignmentIsAgent: userTeamAssignments.isAgent,
        assignmentUserId: userTeamAssignments.userId,
        displayName: userProfile.displayName,
        email: userProfile.emailId,
        availabilityStatus: userProfile.agentAvailabilityStatus,
        activeChats,
        lastSeenAt: userProfile.updatedAt,
      })
      .from(userProfile)
      .leftJoin(
        userTeamAssignments,
        and(
          eq(userTeamAssignments.userId, userProfile.id),
          eq(userTeamAssignments.teamId, teamScope.teamId),
        ),
      )
      .where(
        and(
          eq(userProfile.orgId, orgId),
          // A removed member is gone from every roster: removal deletes the
          // auth user and Postgres nulls auth_id (ON DELETE SET NULL). Not the
          // same as a DISABLED account, which a manager still needs to see.
          isNotNull(userProfile.authId),
          // Managers see the full agent roster (incl. disabled accounts);
          // everyone else only ever sees active accounts.
          ...(canManage ? [] : [eq(userProfile.isActive, true)]),
          isNotNull(userProfile.agentRole),
          or(
            eq(userTeamAssignments.isAgent, true),
            eq(userProfile.userLevel, "ORG"),
          ),
        ),
      )
      .orderBy(asc(userProfile.displayName), asc(userProfile.emailId)),
    db
      .select({ ownerId: organizations.ownerId })
      .from(organizations)
      .where(eq(organizations.id, orgId))
      .limit(1),
  ]);

  const orgOwnerId = orgRow[0]?.ownerId ?? null;

  // Resolve blocked (banned) state from Supabase auth for admins only — the
  // roster shown to non-admins is already limited to active members.
  const blockedMap = canManage
    ? await getBlockedMap([...new Set(memberRows.map((r) => r.agentId))])
    : new Map<string, boolean>();

  // De-dupe (an org member could appear twice via the team/null union).
  const byAgent = new Map<string, LiveAgentRow>();
  for (const row of memberRows) {
    if (byAgent.has(row.agentId)) continue;
    const isAdmin = Boolean(row.memberIsAdmin);
    // Agent duty FOR THIS TEAM: agent_role is the master switch; ORG-level
    // agents serve every team, TEAM-level agents only the teams they are
    // enrolled on (user_team_assignments.is_agent). Account deactivation
    // (is_active) is separate and handled by member management.
    const isActive =
      row.agentRole !== null &&
      (row.userLevel === "ORG" || row.assignmentIsAgent === true);
    const isBlocked = blockedMap.get(row.agentId) ?? false;
    const availability = normalizeAvailability(row.availabilityStatus);
    const isAvailable = availability === "AVAILABLE";
    byAgent.set(row.agentId, {
      memberId: row.memberId,
      agentId: row.agentId,
      displayName: row.displayName,
      email: row.email,
      isAdmin,
      isOwner: row.agentId === orgOwnerId,
      isSelf: row.agentId === access.userId,
      isActive,
      isBlocked,
      status: deriveStatus({ isActive, isBlocked, availability }),
      isAvailable,
      activeChats: row.activeChats ?? 0,
      lastSeenAt: row.lastSeenAt ? row.lastSeenAt.toISOString() : null,
      // ORG-level agents serve every business and hold no assignment row, so
      // there is nothing to remove them FROM here — their membership is
      // org-wide and ends on the Members page. Only a TEAM-level member with a
      // real assignment row for this team can be removed from this business.
      canRemove:
        memberCtx !== null &&
        row.userLevel !== "ORG" &&
        row.assignmentUserId !== null &&
        canRemoveMember(memberCtx, {
          isAdmin,
          userId: row.agentId,
          isOwner: row.agentId === orgOwnerId,
        }),
    });
  }

  const allAgents = [...byAgent.values()];

  return {
    teamId: teamScope.teamId,
    teamName: teamRow[0]?.name ?? "this business",
    // Agents only — duty for this team (or org-wide agents). Non-agent
    // members are managed from Settings → Members.
    agents: allAgents.filter((a) => a.isActive || a.isBlocked),
    canManage,
    viewerIsOwner: access.isOrgOwner,
    viewerId: access.userId,
    // The roster query above is filtered to agent_role IS NOT NULL, so a
    // viewer without duty produces no row at all — hence a flag rather than
    // a lookup into `agents`.
    viewerIsAgent: byAgent.get(access.userId)?.isActive ?? false,
    queueAlertSoundEnabled: readQueueAlertSoundEnabled(
      teamRow[0]?.agentRuntimeConfig,
    ),
    canAddAgents: memberCtx ? canAddMembers(memberCtx) : false,
  };
}

/**
 * The business's waiting-customer alert switch, read out of the
 * agent_runtime_config jsonb. Anything other than an explicit `false` — a
 * missing key, a config written before this existed, a malformed value — reads
 * as ON: a business that never touched the setting should still hear a customer
 * asking for a human.
 */
export function readQueueAlertSoundEnabled(config: unknown): boolean {
  if (!config || typeof config !== "object" || Array.isArray(config)) {
    return true;
  }
  return (
    (config as { queueAlertSoundEnabled?: unknown }).queueAlertSoundEnabled !==
    false
  );
}

/**
 * The alert switch on its own, for the app-wide alert provider — every member
 * of the team needs it (it decides whether their browser rings), so this is
 * scoped by team membership only and carries no Live Agents permission check.
 * Failures read as ON, matching readQueueAlertSoundEnabled.
 */
export async function getQueueAlertSoundEnabled(
  teamId: string,
): Promise<boolean> {
  if (!isDbConfigured()) return true;

  const teamScope = await validateRequestedTeamId(teamId);
  if (!teamScope.ok) return true;

  const [row] = await getDb()
    .select({ agentRuntimeConfig: teams.agentRuntimeConfig })
    .from(teams)
    .where(eq(teams.id, teamScope.teamId))
    .limit(1);

  return readQueueAlertSoundEnabled(row?.agentRuntimeConfig);
}
