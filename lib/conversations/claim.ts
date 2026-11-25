"use server";

import { and, eq, inArray, isNull } from "drizzle-orm";

import { assertPermissionSlug } from "@/lib/access/route-guard";
import { getDb, isDbConfigured } from "@/lib/db";
import { conversations, userProfile } from "@/lib/db/schema";
import {
  cancelConversationQueueEntry,
  enqueueConversationForClaim,
  notifyConversationAgentAssigned,
  releaseConversationAssignment,
} from "@/lib/conversations/do-messages";
import {
  closeOpenOwnership,
  openOwnership,
} from "@/lib/conversations/ownership";
import {
  COMMENT_REFUSALS,
  isCommentConversation,
} from "@/lib/conversations/social-surface";
import { validateRequestedTeamId } from "@/lib/team/validation";

/** Conversation statuses that can still be claimed or released. */
const ACTIVE_STATUSES = ["open", "snoozed"];

export type ClaimConversationResult =
  | { ok: true; agentId: string }
  | { ok: false; message: string; denied?: boolean };

export type ReleaseConversationResult =
  | { ok: true }
  | { ok: false; message: string; denied?: boolean };

/**
 * Take custody of a waiting conversation.
 *
 * Nothing is ever assigned automatically, so this is how a conversation gets an
 * owner: an agent presses Claim on something sitting in Unassigned. The write is
 * conditional on the conversation still being unclaimed, so when two agents
 * press at the same moment exactly one wins and the other is told so — the
 * partial unique index on conversation_agents (one active row per conversation)
 * is the second guard behind it.
 *
 * Claiming also switches the AI off: the claimer owns the next reply, and the
 * chat worker skips the bot for assigned conversations anyway.
 */
export async function claimConversation(
  teamId: string,
  conversationId: string,
): Promise<ClaimConversationResult> {
  await assertPermissionSlug("conversations.manage");

  if (!isDbConfigured()) {
    return { ok: false, message: "Database is not configured." };
  }

  const teamScope = await validateRequestedTeamId(teamId);
  if (!teamScope.ok) {
    return { ok: false, message: teamScope.error, denied: true };
  }

  // A comment is open to every agent and is never claimed (see social-surface.ts).
  if (await isCommentConversation(teamScope.teamId, conversationId)) {
    return { ok: false, message: COMMENT_REFUSALS.claim };
  }

  const db = getDb();
  const agentId = teamScope.profileUserId;

  // Custody means answering the customer, so only live agents may take it —
  // permission to manage conversations is not the same as being on the roster.
  const [profile] = await db
    .select({ agentRole: userProfile.agentRole })
    .from(userProfile)
    .where(eq(userProfile.id, agentId))
    .limit(1);

  if (!profile?.agentRole) {
    return {
      ok: false,
      message:
        "Only live agents can claim conversations. Ask an admin to add you on Settings → Live Agents.",
      denied: true,
    };
  }

  // Conditional on assigned_agent_id IS NULL: the loser of a race updates
  // nothing and gets told who has it, rather than silently stealing custody.
  const claimed = await db
    .update(conversations)
    .set({
      assignedAgentId: agentId,
      assignmentStatus: "assigned",
      aiEnabled: false,
      updatedAt: new Date(),
    })
    .where(
      and(
        eq(conversations.id, conversationId),
        eq(conversations.teamId, teamScope.teamId),
        inArray(conversations.status, ACTIVE_STATUSES),
        isNull(conversations.assignedAgentId),
      ),
    )
    .returning({
      id: conversations.id,
      escalationSummary: conversations.escalationSummary,
      escalationReason: conversations.escalationReason,
      escalationConfidence: conversations.escalationConfidence,
      escalatedAt: conversations.escalatedAt,
    });

  const row = claimed[0];
  if (!row) {
    return {
      ok: false,
      message: "Another agent already claimed this conversation.",
    };
  }

  // Ownership history: assigned_by is the claimer themselves, and the escalation
  // context moves onto the row (see lib/conversations/ownership.ts). The
  // conditional UPDATE above already decided the race, so a rejected insert here
  // would mean a stale open row rather than a lost claim — not worth telling the
  // agent about, since they do own the conversation.
  await openOwnership({
    conversationId,
    agentId,
    assignedBy: agentId,
    escalation: row,
  });

  // Best-effort worker sync: stop the wait timer and tell the customer somebody
  // has joined. Neither can undo the claim, so failures are logged, not fatal.
  await Promise.all([
    cancelConversationQueueEntry(teamScope.teamId, conversationId),
    notifyConversationAgentAssigned(teamScope.teamId, conversationId, agentId),
  ]);

  return { ok: true, agentId };
}

/**
 * Hand a claimed conversation back to the queue so another agent can take it.
 *
 * This is a handover between people, not a handover to the AI: ai_enabled stays
 * off and the conversation returns to Unassigned with a fresh wait window (and a
 * fresh alert for the rest of the team). Giving it back to the AI is the
 * separate "AI Responding" toggle.
 */
export async function releaseConversation(
  teamId: string,
  conversationId: string,
): Promise<ReleaseConversationResult> {
  await assertPermissionSlug("conversations.manage");

  if (!isDbConfigured()) {
    return { ok: false, message: "Database is not configured." };
  }

  const teamScope = await validateRequestedTeamId(teamId);
  if (!teamScope.ok) {
    return { ok: false, message: teamScope.error, denied: true };
  }

  if (await isCommentConversation(teamScope.teamId, conversationId)) {
    return { ok: false, message: COMMENT_REFUSALS.release };
  }

  const db = getDb();
  const agentId = teamScope.profileUserId;

  // Only the current owner hands their own conversation back — releasing
  // someone else's chat out from under them is a different (manager) action.
  const released = await db
    .update(conversations)
    .set({
      assignedAgentId: null,
      assignmentStatus: "queued",
      escalatedAt: new Date(),
      updatedAt: new Date(),
    })
    .where(
      and(
        eq(conversations.id, conversationId),
        eq(conversations.teamId, teamScope.teamId),
        eq(conversations.assignedAgentId, agentId),
      ),
    )
    .returning({ id: conversations.id, reason: conversations.escalationReason });

  if (!released[0]) {
    return {
      ok: false,
      message: "You can only release a conversation you are handling.",
    };
  }

  await closeOpenOwnership(conversationId);

  // The widget pins the assigned agent's identity and presence from the
  // agent_assigned frame it got on the claim, and only an agent_released frame
  // clears it. Without this the customer keeps seeing the agent who just left
  // as their (online) contact while the conversation is back in the queue.
  // Postgres is already correct above, so the worker call is purely the live
  // notification — its own DB release is a no-op on an unassigned conversation.
  await releaseConversationAssignment(teamScope.teamId, conversationId, agentId);

  // Back into the queue: restarts the wait window and alerts the team.
  await enqueueConversationForClaim(
    teamScope.teamId,
    conversationId,
    released[0].reason ?? "Released by an agent — waiting for someone to take over",
  );

  return { ok: true };
}
