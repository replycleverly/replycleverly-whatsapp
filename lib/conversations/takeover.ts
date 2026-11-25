"use server";

import { and, eq } from "drizzle-orm";

import { assertPermissionSlug } from "@/lib/access/route-guard";
import { getDb, isDbConfigured } from "@/lib/db";
import { conversations, teams } from "@/lib/db/schema";
import {
  AI_CHANNEL_DISABLED_MESSAGE,
  isAiChannelEnabled,
} from "@/lib/ai-agent/channel-ai";
import { releaseConversationAssignment } from "@/lib/conversations/do-messages";
import {
  closeOpenOwnership,
  getOpenOwnership,
  openOwnership,
} from "@/lib/conversations/ownership";
import {
  COMMENT_REFUSALS,
  isCommentConversation,
} from "@/lib/conversations/social-surface";
import { validateRequestedTeamId } from "@/lib/team/validation";

export type ToggleAiResult =
  | { ok: true; aiEnabled: boolean; assignedAgentId: string | null }
  | { ok: false; message: string; denied?: boolean };

/**
 * Flip the per-conversation "AI Responding" flag.
 *
 * Turning AI OFF = human takeover: the conversation is assigned to the current
 * agent (assignedAgentId) and that agent's active-chat counter is incremented.
 * Turning AI ON hands the conversation back to the AI runtime and releases the
 * agent's capacity if they were the assignee.
 *
 * Either direction requires the conversation to be yours or unheld — see the
 * custody check below.
 */
export async function setConversationAiEnabled(
  teamId: string,
  conversationId: string,
  aiEnabled: boolean,
): Promise<ToggleAiResult> {
  await assertPermissionSlug("conversations.manage");

  if (!isDbConfigured()) {
    return { ok: false, message: "Database is not configured." };
  }

  const teamScope = await validateRequestedTeamId(teamId);
  if (!teamScope.ok) {
    return { ok: false, message: teamScope.error, denied: true };
  }

  // Comments are manual-only and unclaimed: neither a takeover nor a hand-back
  // to the AI means anything on one (see social-surface.ts).
  if (await isCommentConversation(teamScope.teamId, conversationId)) {
    return { ok: false, message: COMMENT_REFUSALS.ai };
  }

  const db = getDb();
  const agentId = teamScope.profileUserId;

  const [conversationRow] = await db
    .select({
      id: conversations.id,
      channel: conversations.channel,
      assignedAgentId: conversations.assignedAgentId,
      // Carried onto the ownership row when this toggle is what gives the agent
      // custody, exactly as Claim does — see lib/conversations/ownership.ts.
      escalationSummary: conversations.escalationSummary,
      escalationReason: conversations.escalationReason,
      escalationConfidence: conversations.escalationConfidence,
      escalatedAt: conversations.escalatedAt,
    })
    .from(conversations)
    .where(
      and(
        eq(conversations.id, conversationId),
        eq(conversations.teamId, teamScope.teamId),
      ),
    )
    .limit(1);

  if (!conversationRow) {
    return { ok: false, message: "Conversation not found." };
  }

  // Handing a conversation to the AI on a channel whose Deployment switch is
  // off would strand it: the worker leaves it for humans there, so nobody would
  // answer. The panel disables the switch with the same explanation; this is
  // the enforcement. Voice is answered by call, outside that switch. Turning
  // the AI OFF is always allowed.
  if (aiEnabled && conversationRow.channel.toLowerCase() !== "voice") {
    const [team] = await db
      .select({ agentRuntimeConfig: teams.agentRuntimeConfig })
      .from(teams)
      .where(eq(teams.id, teamScope.teamId))
      .limit(1);
    if (
      !isAiChannelEnabled(
        team?.agentRuntimeConfig,
        conversationRow.channel.toLowerCase(),
      )
    ) {
      return { ok: false, message: AI_CHANNEL_DISABLED_MESSAGE };
    }
  }

  const previousAssignee = conversationRow.assignedAgentId ?? null;

  // Custody rule, enforced here and not only by the composer: this toggle acts
  // ONLY on a conversation you hold or one no human holds. The panel already
  // hides it for someone else's chat (custody 'other' renders no switch), but a
  // server action is callable directly — without this check any holder of
  // conversations.manage could clear another agent's assignment mid-reply, or
  // take their customer off them, neither of which the product offers. Same
  // rule, same shape, as releaseConversation in lib/conversations/claim.ts.
  if (previousAssignee && previousAssignee !== agentId) {
    return {
      ok: false,
      message: "Another agent is handling this conversation.",
    };
  }

  // Takeover assigns the acting agent; handing back to AI must CLEAR the
  // assignment — the chat worker routes on assigned_agent_id and skips the AI
  // for assigned conversations, so leaving it set would silence the AI.
  const nextAssignee = aiEnabled ? null : agentId;

  await db
    .update(conversations)
    .set({
      aiEnabled,
      assignedAgentId: nextAssignee,
      // Keep custody and assignment state in step: the inbox views split on
      // these two columns, so a takeover that left assignment_status behind
      // would file the conversation under the wrong tab.
      assignmentStatus: aiEnabled ? "none" : "assigned",
      updatedAt: new Date(),
    })
    .where(
      and(
        eq(conversations.id, conversationId),
        eq(conversations.teamId, teamScope.teamId),
      ),
    );

  if (aiEnabled) {
    // Close any open ownership row (mirrors the worker's
    // releaseConversationToAi). No open row is normal — the AI may have held
    // the conversation throughout.
    await closeOpenOwnership(conversationId);

    // Best-effort worker sync: decrements the released agent's live load in
    // the TeamPresence DO and pings the dispatcher so queued conversations
    // retry immediately. The Postgres writes above are the durable fallback —
    // the DO load self-heals when the agent's presence socket reconnects.
    if (previousAssignee) {
      await releaseConversationAssignment(
        teamScope.teamId,
        conversationId,
        previousAssignee,
      );
    }
  } else {
    // Switching the AI off is a takeover: this agent now owns the conversation,
    // and the ownership timeline has to say so. Without this the custody is real
    // (assigned_agent_id is set) but invisible — and the hand-back above would
    // later close a row that was never opened.
    const open = await getOpenOwnership(conversationId);

    if (open?.agentId !== agentId) {
      // A stale open row from an agent who no longer holds the assignment (the
      // worker's releaseConversationToAi clears assigned_agent_id without
      // closing it). Close it first — the partial unique index allows only one
      // open row at a time. The custody check above already rules out a LIVE
      // assignment belonging to someone else.
      if (open) await closeOpenOwnership(conversationId);

      await openOwnership({
        conversationId,
        agentId,
        assignedBy: agentId,
        escalation: conversationRow,
      });
    }
    // Already the open owner (they claimed it, then toggled AI off and on
    // again): the custody period never ended, so it must not be split in two.
  }

  return { ok: true, aiEnabled, assignedAgentId: nextAssignee };
}
