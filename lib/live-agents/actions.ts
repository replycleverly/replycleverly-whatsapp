"use server";

import { revalidatePath } from "next/cache";
import { and, eq } from "drizzle-orm";

import { getDb, isDbConfigured } from "@/lib/db";
import { teams, userProfile, userTeamAssignments } from "@/lib/db/schema";
import { loadBusinessAccessContext } from "@/lib/business/queries";
import { canManageLiveAgents, canViewLiveAgents } from "./permissions";
import { validateRequestedTeamId } from "@/lib/team/validation";
import { createAdminClient } from "@/lib/supabase/admin";
import { getAuthUser } from "@/lib/auth/user";

import { guardRankedTarget } from "@/lib/access/rank";
import { logAudit } from "@/lib/audit/log";

import { renameAgentSchema } from "./schemas";

import { getLiveAgentsPageData, getQueueAlertSoundEnabled } from "./queries";
import { normalizeAvailability } from "./types";
import type { AgentAvailability, LiveAgentMutationResult } from "./types";

const LIVE_AGENTS_PATH = "/dashboard/settings/live-agents";

export async function fetchLiveAgentsPageData(teamId: string) {
  return getLiveAgentsPageData(teamId);
}

type PresenceMutationContext = {
  teamId: string;
  orgId: string;
  /** Resolved profile user id of the caller. */
  selfId: string;
  canManage: boolean;
};

async function resolvePresenceContext(
  teamId: string,
): Promise<PresenceMutationContext | LiveAgentMutationResult> {
  if (!isDbConfigured()) {
    return { error: "Database is not configured." };
  }

  const teamScope = await validateRequestedTeamId(teamId);
  if (!teamScope.ok) {
    return { error: teamScope.error };
  }

  // Same gate as the page itself: live_agent.view to be here at all,
  // live_agent.manage to mutate anything beyond your own presence.
  const access = await loadBusinessAccessContext({
    profileUserId: teamScope.profileUserId,
    profileOrgId: teamScope.orgId,
    isOrgLevel: teamScope.isOrgLevel,
    isTeamLevel: !teamScope.isOrgLevel,
  });

  if (!canViewLiveAgents(access)) {
    return { error: "You need the Live Agents permission to do this." };
  }

  return {
    teamId: teamScope.teamId,
    orgId: teamScope.orgId,
    selfId: access.userId,
    canManage: canManageLiveAgents(access),
  };
}

function isMutationError(
  value: PresenceMutationContext | LiveAgentMutationResult,
): value is LiveAgentMutationResult {
  return "error" in value;
}

/**
 * Availability lives on user_profile.agent_availability_status — the SAME
 * column the chat worker's assignment eligibility (step 1) filters on, so this
 * control actually gates auto-assignment. True socket liveness stays with the
 * worker's TeamPresence DO (step 2).
 */
async function setAvailabilityStatus(
  agentId: string,
  status: AgentAvailability,
): Promise<void> {
  const db = getDb();
  await db
    .update(userProfile)
    .set({
      agentAvailabilityStatus: status,
      updatedAt: new Date(),
    })
    .where(eq(userProfile.id, agentId));
}

/**
 * Set presence online/offline for an agent. Callers may only flip their own
 * presence ("logging in = online") unless they can manage members, in which
 * case they may flip any agent on the team.
 */
export async function setAgentPresence(
  teamId: string,
  agentId: string,
  isOnline: boolean,
): Promise<LiveAgentMutationResult> {
  const ctx = await resolvePresenceContext(teamId);
  if (isMutationError(ctx)) return ctx;

  if (agentId !== ctx.selfId && !ctx.canManage) {
    return { error: "You can only change your own status." };
  }

  await setAvailabilityStatus(agentId, isOnline ? "AVAILABLE" : "AWAY");
  revalidatePath(LIVE_AGENTS_PATH);

  return { success: isOnline ? "You are now online." : "You are now offline." };
}

/**
 * "Logging in = online" — flips the current user's presence to online for the
 * active team. Safe to call on dashboard mount.
 */
export async function markSelfOnline(
  teamId: string,
): Promise<LiveAgentMutationResult> {
  const ctx = await resolvePresenceContext(teamId);
  if (isMutationError(ctx)) return ctx;

  await setAvailabilityStatus(ctx.selfId, "AVAILABLE");
  revalidatePath(LIVE_AGENTS_PATH);

  return { success: "You are now online." };
}

export async function markSelfOffline(
  teamId: string,
): Promise<LiveAgentMutationResult> {
  const ctx = await resolvePresenceContext(teamId);
  if (isMutationError(ctx)) return ctx;

  await setAvailabilityStatus(ctx.selfId, "AWAY");
  revalidatePath(LIVE_AGENTS_PATH);

  return { success: "You are now offline." };
}

/**
 * Turn the waiting-customer alert sound on or off for the whole business
 * (teams.agent_runtime_config.queueAlertSoundEnabled). The page hides the
 * switch from viewers who cannot manage live agents; this is what enforces it.
 *
 * The stored config is patched, never rebuilt: agent_runtime_config carries
 * keys this feature knows nothing about (the worker's
 * agent_assignment_timeout_minutes among them), and rewriting the object from a
 * typed default would silently drop them.
 */
export async function setQueueAlertSoundAction(
  teamId: string,
  enabled: boolean,
): Promise<LiveAgentMutationResult> {
  const ctx = await resolvePresenceContext(teamId);
  if (isMutationError(ctx)) return ctx;

  if (!ctx.canManage) {
    return {
      error: "You need the Live Agents manage permission to change this.",
    };
  }

  const db = getDb();
  const [team] = await db
    .select({ agentRuntimeConfig: teams.agentRuntimeConfig })
    .from(teams)
    .where(
      and(
        eq(teams.id, ctx.teamId),
        eq(teams.orgId, ctx.orgId),
        eq(teams.isDeleted, false),
      ),
    )
    .limit(1);

  if (!team) {
    return { error: "Business not found." };
  }

  const base =
    team.agentRuntimeConfig &&
    typeof team.agentRuntimeConfig === "object" &&
    !Array.isArray(team.agentRuntimeConfig)
      ? (team.agentRuntimeConfig as Record<string, unknown>)
      : {};

  const updated = await db
    .update(teams)
    .set({
      agentRuntimeConfig: { ...base, queueAlertSoundEnabled: enabled },
      updatedAt: new Date(),
    })
    .where(
      and(
        eq(teams.id, ctx.teamId),
        eq(teams.orgId, ctx.orgId),
        eq(teams.isDeleted, false),
      ),
    )
    .returning({ id: teams.id });

  if (updated.length === 0) {
    return { error: "Failed to save the alert sound setting." };
  }

  revalidatePath(LIVE_AGENTS_PATH);

  return {
    success: enabled
      ? "Alert sound on for waiting customers."
      : "Alert sound off for waiting customers.",
  };
}

/**
 * Read the business's alert switch for the app-wide alert provider. Team
 * membership is the only gate — see getQueueAlertSoundEnabled.
 */
export async function fetchQueueAlertSoundEnabled(
  teamId: string,
): Promise<boolean> {
  return getQueueAlertSoundEnabled(teamId);
}



/**
 * The signed-in user's OWN agent status for the header availability control.
 * `isAgent` is scoped to the given team: true for ORG-level agents (they
 * serve every business) or TEAM-level agents enrolled on that team.
 * Deliberately independent of live_agent.view — every agent gets the toggle.
 */
export async function getMyAgentStatus(
  teamId: string | null,
): Promise<{ isAgent: boolean; availability: AgentAvailability }> {
  if (!isDbConfigured()) {
    return { isAgent: false, availability: "AWAY" };
  }

  const user = await getAuthUser();
  if (!user) {
    return { isAgent: false, availability: "AWAY" };
  }

  const db = getDb();
  const [profile] = await db
    .select({
      agentRole: userProfile.agentRole,
      userLevel: userProfile.userLevel,
      availability: userProfile.agentAvailabilityStatus,
    })
    .from(userProfile)
    .where(and(eq(userProfile.id, user.id), eq(userProfile.isActive, true)))
    .limit(1);

  if (!profile || profile.agentRole === null) {
    return { isAgent: false, availability: "AWAY" };
  }

  let servesSelectedTeam = profile.userLevel === "ORG";
  if (!servesSelectedTeam && teamId) {
    const [enrolment] = await db
      .select({ teamId: userTeamAssignments.teamId })
      .from(userTeamAssignments)
      .where(
        and(
          eq(userTeamAssignments.userId, user.id),
          eq(userTeamAssignments.teamId, teamId),
          eq(userTeamAssignments.isAgent, true),
        ),
      )
      .limit(1);
    servesSelectedTeam = Boolean(enrolment);
  }

  return {
    isAgent: servesSelectedTeam,
    availability: normalizeAvailability(profile.availability),
  };
}

/**
 * Set the signed-in user's OWN availability (global presence — the same flag
 * the chat worker's assignment eligibility respects). Only agents may call
 * it; acts strictly on self, so no rank rules apply.
 */
export async function setMyAvailability(
  status: AgentAvailability,
): Promise<LiveAgentMutationResult> {
  if (!isDbConfigured()) {
    return { error: "Database is not configured." };
  }

  const user = await getAuthUser();
  if (!user) {
    return { error: "You must be signed in." };
  }

  const db = getDb();
  const [profile] = await db
    .select({ agentRole: userProfile.agentRole })
    .from(userProfile)
    .where(and(eq(userProfile.id, user.id), eq(userProfile.isActive, true)))
    .limit(1);

  if (!profile || profile.agentRole === null) {
    return { error: "Only live agents can change availability." };
  }

  await setAvailabilityStatus(user.id, status);
  revalidatePath(LIVE_AGENTS_PATH);

  const confirmation: Record<AgentAvailability, string> = {
    AVAILABLE: "You are now available.",
    AWAY: "You are now away.",
    OFFLINE: "You are now offline.",
  };
  return { success: confirmation[status] };
}

/** Force an agent unavailable (used when disabling/blocking). */
async function forcePresenceOffline(agentId: string): Promise<void> {
  await setAvailabilityStatus(agentId, "OFFLINE");
}

/**
 * Enable or disable agent duty FOR THIS TEAM. Agent ↔ team is one-to-many:
 *  - TEAM-level members: the toggle flips user_team_assignments.is_agent for
 *    this team. agent_role (the master switch) is set while they serve at
 *    least one team and cleared when the last enrolment goes; presence is
 *    only forced offline when no enrolments remain.
 *  - ORG-level members serve every team, so the toggle is global: it flips
 *    agent_role itself.
 * Never touches account access (is_active/status) — a disabled agent can
 * still log in; they just stop being assignable to chats.
 *
 * Self-targeting is allowed here and nowhere else (see the guard below).
 */
export async function setAgentActiveAction(
  teamId: string,
  memberId: string,
  active: boolean,
): Promise<LiveAgentMutationResult> {
  const ctx = await resolvePresenceContext(teamId);
  if (isMutationError(ctx)) return ctx;

  if (!ctx.canManage) {
    return { error: "You do not have permission to manage agents." };
  }

  // Rank rules, with ONE deliberate exception: you may put YOURSELF on or off
  // agent duty. The guard's no-self rule exists to stop people locking
  // themselves out (block, deactivate, remove), and duty is not account
  // access — an agent who steps off duty still logs in and uses the whole
  // dashboard, they just stop being claimable. Without this exception the org
  // owner could never become an agent at all: rule 1 blocks them as self and
  // rule 2 blocks everyone else from targeting the owner, so their presence
  // socket would be refused by the chat worker (which requires agent_role)
  // forever. Targeting ANYONE ELSE still goes through the full guard, so the
  // owner stays untouchable and admin accounts stay owner-only.
  if (memberId !== ctx.selfId) {
    const rankError = await guardRankedTarget(ctx.orgId, ctx.selfId, memberId);
    if (rankError) return { error: rankError };
  }

  try {
    const db = getDb();
    const [target] = await db
      .select({
        id: userProfile.id,
        userLevel: userProfile.userLevel,
      })
      .from(userProfile)
      .where(eq(userProfile.id, memberId))
      .limit(1);

    if (!target) {
      return { error: "Agent not found." };
    }

    if (target.userLevel === "ORG") {
      // ORG-level agents serve every team — the toggle is global.
      await db
        .update(userProfile)
        .set({ agentRole: active ? "AGENT" : null, updatedAt: new Date() })
        .where(eq(userProfile.id, memberId));

      if (!active) {
        await forcePresenceOffline(memberId);
      }

      revalidatePath(LIVE_AGENTS_PATH);
      return {
        success: active
          ? "Agent enabled for every business."
          : "Agent disabled.",
      };
    }

    if (active) {
      // Enrol for this team (upsert covers members without a row yet).
      await db
        .insert(userTeamAssignments)
        .values({ userId: memberId, teamId: ctx.teamId, isAgent: true })
        .onConflictDoUpdate({
          target: [userTeamAssignments.userId, userTeamAssignments.teamId],
          set: { isAgent: true },
        });
      await db
        .update(userProfile)
        .set({ agentRole: "AGENT", updatedAt: new Date() })
        .where(eq(userProfile.id, memberId));

      revalidatePath(LIVE_AGENTS_PATH);
      return { success: "Agent enabled for this business." };
    }

    // Disable for this team; the master switch only clears when no
    // enrolments remain.
    await db
      .update(userTeamAssignments)
      .set({ isAgent: false })
      .where(
        and(
          eq(userTeamAssignments.userId, memberId),
          eq(userTeamAssignments.teamId, ctx.teamId),
        ),
      );

    const remaining = await db
      .select({ teamId: userTeamAssignments.teamId })
      .from(userTeamAssignments)
      .where(
        and(
          eq(userTeamAssignments.userId, memberId),
          eq(userTeamAssignments.isAgent, true),
        ),
      );

    if (remaining.length === 0) {
      await db
        .update(userProfile)
        .set({ agentRole: null, updatedAt: new Date() })
        .where(eq(userProfile.id, memberId));
      await forcePresenceOffline(memberId);
    }

    revalidatePath(LIVE_AGENTS_PATH);
    return {
      success:
        remaining.length === 0
          ? "Agent disabled."
          : "Agent disabled for this business.",
    };
  } catch (error) {
    console.error("[live-agents] setAgentActiveAction failed", error);
    return { error: "Failed to update the agent." };
  }
}

/**
 * Rename an agent — `user_profile.display_name`. One name does the whole job:
 * the dashboard identifies the person by it and the chat worker stamps it on
 * every message they send, so it is also what the customer reads.
 *
 * Same shape as the duty toggle: live_agent.manage to do it at all, and the
 * rank guard for anyone other than yourself (the owner stays untouchable, admin
 * accounts stay owner-only). Renaming YOURSELF is the deliberate exception —
 * it is the same edit the Profile page already offers, and the org owner is
 * untouchable to everyone else by rank, so without it a one-person business
 * would have no route to its own agent name at all.
 */
export async function renameAgentAction(
  teamId: string,
  agentId: string,
  displayName: string,
): Promise<LiveAgentMutationResult> {
  const ctx = await resolvePresenceContext(teamId);
  if (isMutationError(ctx)) return ctx;

  if (!ctx.canManage) {
    return { error: "You do not have permission to manage agents." };
  }

  const parsed = renameAgentSchema.safeParse({ displayName });
  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message ?? "Enter a valid name." };
  }
  const nextName = parsed.data.displayName;

  if (agentId !== ctx.selfId) {
    const rankError = await guardRankedTarget(ctx.orgId, ctx.selfId, agentId);
    if (rankError) return { error: rankError };
  }

  try {
    const db = getDb();
    // Scoped to the caller's org: agentId arrives from the client, and the
    // rank guard above says nothing about someone else's tenant.
    const [target] = await db
      .select({
        id: userProfile.id,
        authId: userProfile.authId,
        displayName: userProfile.displayName,
        email: userProfile.emailId,
      })
      .from(userProfile)
      .where(and(eq(userProfile.id, agentId), eq(userProfile.orgId, ctx.orgId)))
      .limit(1);

    if (!target) {
      return { error: "Agent not found." };
    }

    const [updated] = await db
      .update(userProfile)
      .set({ displayName: nextName, updatedAt: new Date() })
      .where(eq(userProfile.id, target.id))
      .returning({ id: userProfile.id });

    if (!updated) {
      return { error: "Failed to rename the agent." };
    }

    // Keep the auth copy in step — it is what the header and the session read
    // for this user; a drift here shows one name on the roster and another in
    // their own dashboard.
    if (target.authId) {
      const admin = createAdminClient();
      const { error } = await admin.auth.admin.updateUserById(target.authId, {
        user_metadata: { display_name: nextName },
      });
      if (error) {
        console.error("[live-agents] renameAgentAction auth sync failed", error);
      }
    }

    await logAudit({
      teamId: ctx.teamId,
      orgId: ctx.orgId,
      actorId: ctx.selfId,
      action: "live_agent.renamed",
      label: "Live agent renamed",
      category: "Live Agents",
      detail: `${target.displayName || target.email} → ${nextName}`,
      metadata: { agentId: target.id, previous: target.displayName },
    });

    revalidatePath(LIVE_AGENTS_PATH);
    // The name is rendered by the dashboard LAYOUT (header) for the signed-in
    // user, so a self-rename needs the layout re-rendered, not just this page.
    if (target.id === ctx.selfId) {
      revalidatePath("/dashboard", "layout");
    }

    return { success: "Name updated." };
  } catch (error) {
    console.error("[live-agents] renameAgentAction failed", error);
    return { error: "Failed to rename the agent." };
  }
}

/**
 * Disable or enable an agent's ACCOUNT — "Disable account" in the UI, a
 * Supabase auth ban underneath (~100 years; enabling clears it). Admins only,
 * and disabling also forces the agent's presence offline.
 *
 * The widest of the three off-switches on this page: it locks the person out of
 * ReplyCleverly entirely, every business, rather than ending agent duty
 * (setAgentActiveAction) or membership of one business (removeTeamMember). The
 * internal `blocked`/`isBlocked` naming stays — the underlying mechanism really
 * is a ban, and only the customer-facing words changed.
 */
export async function blockAgentAction(
  teamId: string,
  agentUserId: string,
  blocked: boolean,
): Promise<LiveAgentMutationResult> {
  const ctx = await resolvePresenceContext(teamId);
  if (isMutationError(ctx)) return ctx;

  if (!ctx.canManage) {
    return { error: "You do not have permission to manage agents." };
  }

  // Rank rules: no self-block, owner untouchable, admins only by the owner.
  const rankError = await guardRankedTarget(ctx.orgId, ctx.selfId, agentUserId);
  if (rankError) return { error: rankError };

  try {
    const admin = createAdminClient();
    const { error } = await admin.auth.admin.updateUserById(agentUserId, {
      ban_duration: blocked ? "876000h" : "none",
    });

    if (error) {
      return { error: error.message };
    }

    if (blocked) {
      await forcePresenceOffline(agentUserId);
    }

    revalidatePath(LIVE_AGENTS_PATH);
    return {
      success: blocked ? "Account disabled." : "Account enabled.",
    };
  } catch (error) {
    console.error("[live-agents] blockAgentAction failed", error);
    return { error: "Failed to update the account." };
  }
}

/**
 * Send a password reset email to an agent via Supabase. Admins only. Uses the
 * service-role client to trigger Supabase's recovery email so the agent can set
 * a new password through the standard update-password flow.
 */
export async function resetAgentPasswordAction(
  teamId: string,
  agentEmail: string,
): Promise<LiveAgentMutationResult> {
  const ctx = await resolvePresenceContext(teamId);
  if (isMutationError(ctx)) return ctx;

  if (!ctx.canManage) {
    return { error: "You do not have permission to manage agents." };
  }

  const email = agentEmail.trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return { error: "Enter a valid email address." };
  }

  // Rank rules apply to password resets too — resolve the target by email.
  const db = getDb();
  const [target] = await db
    .select({ id: userProfile.id })
    .from(userProfile)
    .where(eq(userProfile.emailId, email))
    .limit(1);
  if (!target) {
    return { error: "Agent not found." };
  }
  const rankError = await guardRankedTarget(ctx.orgId, ctx.selfId, target.id);
  if (rankError) return { error: rankError };

  const baseUrl =
    process.env.NEXT_PUBLIC_SITE_URL ??
    process.env.APP_URL ??
    "https://app.replycleverly.com";

  try {
    const admin = createAdminClient();
    const { error } = await admin.auth.resetPasswordForEmail(email, {
      redirectTo: `${baseUrl}/auth/update-password`,
    });

    if (error) {
      return { error: error.message };
    }

    return { success: "Password reset email sent." };
  } catch (error) {
    console.error("[live-agents] resetAgentPasswordAction failed", error);
    return { error: "Failed to send the password reset email." };
  }
}
