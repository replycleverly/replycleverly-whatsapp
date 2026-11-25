"use server";

import { randomUUID } from "node:crypto";

import { and, eq } from "drizzle-orm";

import {
  buildCsatPromptMessage,
  hasCsatBeenHandled,
  resolveCsatConfig,
} from "@/lib/ai";
import { assertPermissionSlug } from "@/lib/access/route-guard";
import { getDb, isDbConfigured } from "@/lib/db";
import { conversations, messages, teams } from "@/lib/db/schema";
import {
  broadcastConversationResolved,
  postTrustedConversationMessage,
  releaseConversationAssignment,
} from "@/lib/conversations/do-messages";
import { closeOpenOwnership } from "@/lib/conversations/ownership";
import { sendQuestionnaireAfterConversationResolved } from "@/lib/questionnaires/invitations";
import { recordConversationStatusEvent } from "@/lib/conversations/status-events";
import { validateRequestedTeamId } from "@/lib/team/validation";

const RESOLVED_STATUS = "resolved";

export type ResolveConversationResult =
  | { ok: true; csatSent: boolean }
  | { ok: false; message: string; denied?: boolean };

/**
 * Mark a conversation as resolved (team-scoped). If the business has CSAT
 * enabled and no CSAT request has been sent / rating captured for this
 * conversation yet, append a bot message with the configured prompt and stamp
 * conversations.csat_requested_at — which, with csat_rating still NULL, is what
 * "awaiting a rating" means.
 *
 * Resolving also releases the assigned agent (worker release + capacity
 * counters), so a reopened conversation returns to the AI workflow until it
 * escalates again.
 *
 * NOT the only sender of the in-chat request: a conversation the AI handled
 * alone never reaches this action (nobody resolves a chat that needed no
 * human), so the chat worker asks for those itself once they go idle —
 * ChatRoom.maybeSendIdleCsatPrompt in workers/rc-widget-websocket. The two
 * paths write the same column contract (csat_requested_at → csat_rating +
 * csat_rated_at) and each checks hasCsatBeenHandled, so a conversation is only
 * ever asked once.
 */
export async function resolveConversation(
  teamId: string,
  conversationId: string,
): Promise<ResolveConversationResult> {
  await assertPermissionSlug("conversations.manage");

  if (!isDbConfigured()) {
    return { ok: false, message: "Database is not configured." };
  }

  const teamScope = await validateRequestedTeamId(teamId);
  if (!teamScope.ok) {
    return { ok: false, message: teamScope.error, denied: true };
  }

  const db = getDb();

  const [conversationRow] = await db
    .select({
      id: conversations.id,
      status: conversations.status,
      assignedAgentId: conversations.assignedAgentId,
      csatRequestedAt: conversations.csatRequestedAt,
      csatRating: conversations.csatRating,
      // Comments are public: a rating request there would be posted
      // under the customer's comment, so they never get one.
      kind: conversations.kind,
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

  // Questionnaire after resolve (Questionnaires → Automatic sending). Posted
  // BEFORE the CSAT question so CSAT stays the last message and the customer's
  // next reply is still read as the rating. Never throws; sends at most once
  // per conversation (a partial unique index), and skips comments itself.
  if (conversationRow.kind === "message" && conversationRow.status !== RESOLVED_STATUS) {
    await sendQuestionnaireAfterConversationResolved(
      teamScope.teamId,
      conversationRow.id,
    );
  }

  // Decide whether to send a CSAT request.
  let csatSent = false;
  if (conversationRow.kind === "message" && !hasCsatBeenHandled(conversationRow)) {
    const [teamRow] = await db
      .select({
        customerServiceConfig: teams.customerServiceConfig,
      })
      .from(teams)
      .where(
        and(
          eq(teams.id, teamScope.teamId),
          eq(teams.orgId, teamScope.orgId),
          eq(teams.isDeleted, false),
        ),
      )
      .limit(1);

    // Customer Service → Post-chat Satisfaction (CustomerServiceConfig.csat) is
    // the single source of truth for whether the post-chat CSAT request is sent.
    const csat = resolveCsatConfig(teamRow?.customerServiceConfig ?? null);
    if (csat.enabled && csat.promptMessage.trim().length > 0) {
      csatSent = true;

      // The request carries the 1–5 scale in the business's chosen style — chat
      // has no rating buttons, so the options have to be part of the message.
      const promptWithScale = buildCsatPromptMessage(csat);

      // Send through the chat worker so the customer actually receives it live
      // (widget WebSocket frame / channel provider delivery) — the DO also
      // persists it. Fall back to a direct insert when the worker is
      // unreachable so the prompt is at least on record.
      const messageId = await postTrustedConversationMessage(
        teamScope.teamId,
        conversationRow.id,
        promptWithScale,
        "bot",
      );
      if (!messageId) {
        await db.insert(messages).values({
          id: randomUUID(),
          conversationId: conversationRow.id,
          senderType: "bot",
          content: promptWithScale,
          createdAt: new Date(),
        });
      }
    }
  }

  await db
    .update(conversations)
    .set({
      status: RESOLVED_STATUS,
      // Only stamped when the request actually went out: csat_requested_at with
      // a NULL csat_rating is what makes the customer's next message parse as a
      // rating, so it must never be set for a prompt nobody received.
      ...(csatSent ? { csatRequestedAt: new Date() } : {}),
      updatedAt: new Date(),
    })
    .where(
      and(
        eq(conversations.id, conversationRow.id),
        eq(conversations.teamId, teamScope.teamId),
      ),
    );

  // Thread marker: one row per close, so a conversation that is resolved more
  // than once reads as a sequence rather than a single overwritten timestamp.
  // Guarded on the previous status — pressing Resolve on an already-resolved
  // conversation changes nothing and must not leave a second marker.
  if (conversationRow.status !== RESOLVED_STATUS) {
    await recordConversationStatusEvent({
      conversationId: conversationRow.id,
      status: "resolved",
      source: "dashboard",
      actorId: teamScope.profileUserId,
    });
  }

  // A comment is on every agent's screen, so a colleague's Resolve has to take
  // it off theirs live too (silent: nothing is sent to the customer).
  if (conversationRow.kind === "comment" && conversationRow.status !== RESOLVED_STATUS) {
    await broadcastConversationResolved(
      teamScope.teamId,
      conversationRow.id,
      "dashboard",
    );
  }

  // Resolving frees the assigned agent. Release through the chat worker so
  // the TeamPresence DO decrements the agent's live load and the dispatcher
  // retries queued conversations immediately; without this the agent stays
  // "at capacity" in the worker until their presence socket reconnects.
  if (conversationRow.assignedAgentId) {
    const released = await releaseConversationAssignment(
      teamScope.teamId,
      conversationRow.id,
      conversationRow.assignedAgentId,
    );

    if (!released) {
      // Worker unreachable — clear the assignment directly so the durable
      // state is still correct; the worker's in-memory load self-heals when
      // the agent's presence socket reconnects.
      await db
        .update(conversations)
        .set({ assignedAgentId: null, updatedAt: new Date() })
        .where(
          and(
            eq(conversations.id, conversationRow.id),
            eq(conversations.teamId, teamScope.teamId),
          ),
        );
      await closeOpenOwnership(conversationRow.id);
    }

  }

  return { ok: true, csatSent };
}
