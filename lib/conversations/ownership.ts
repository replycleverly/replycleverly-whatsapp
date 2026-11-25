import "server-only";

import { and, eq, inArray, isNull } from "drizzle-orm";

import { getDb } from "@/lib/db";
import { conversationAgents, conversations } from "@/lib/db/schema";
import {
  enqueueConversationForClaim,
  releaseConversationAssignment,
} from "@/lib/conversations/do-messages";

/** Conversation statuses that can still be handed back to the queue. */
const RELEASABLE_STATUSES = ["open", "snoozed"];

/**
 * The ownership timeline (public.conversation_agents).
 *
 * `conversations.assigned_agent_id` is the CURRENT owner — one column, rewritten
 * on every handover, which is all the chat worker needs to route. This table is
 * the history behind it: one row per custody period, opened when an agent takes
 * the conversation and closed when they let it go. A partial unique index
 * (`unassigned_at IS NULL`) makes "at most one owner at a time" a database
 * guarantee rather than a convention.
 *
 * Every path that changes custody goes through here, because the timeline is
 * only trustworthy if it has no gaps: Claim and the AI-Responding takeover open
 * a row, Release, Resolve and hand-back-to-AI close one. The chat worker keeps
 * its own copy of these writes (workers/rc-widget-websocket/utils/supabase.ts)
 * for the paths it owns — the two must stay in step.
 */

/** Escalation context as it sits on `conversations` before an agent takes over. */
export type OwnershipEscalationSnapshot = {
  escalationSummary: string | null;
  escalationReason: string | null;
  /** numeric(0..1) on `conversations`; comes back from the driver as a string. */
  escalationConfidence: string | number | null;
  escalatedAt: Date | null;
};

/**
 * `conversations.escalation_confidence` is a 0..1 numeric while the ownership
 * row stores a 0..100 smallint. Anything unparseable becomes NULL rather than a
 * rounded 0, which would read as "the AI was certain it should escalate".
 */
function toConfidencePercent(
  value: string | number | null | undefined,
): number | null {
  if (value == null) return null;
  const percent = Math.round(Number(value) * 100);
  return Number.isFinite(percent) ? percent : null;
}

/** The agent currently holding the conversation, per the timeline. */
export async function getOpenOwnership(
  conversationId: string,
): Promise<{ id: string; agentId: string } | null> {
  const [row] = await getDb()
    .select({ id: conversationAgents.id, agentId: conversationAgents.agentId })
    .from(conversationAgents)
    .where(
      and(
        eq(conversationAgents.conversationId, conversationId),
        isNull(conversationAgents.unassignedAt),
      ),
    )
    .limit(1);

  return row ?? null;
}

/**
 * End the current custody period. Safe to call when nobody owns the
 * conversation — a conversation the AI has held throughout has no open row, and
 * that is not an error.
 *
 * @returns the agent who was holding it, or null if nobody was.
 */
export async function closeOpenOwnership(
  conversationId: string,
): Promise<string | null> {
  const closed = await getDb()
    .update(conversationAgents)
    .set({ unassignedAt: new Date() })
    .where(
      and(
        eq(conversationAgents.conversationId, conversationId),
        isNull(conversationAgents.unassignedAt),
      ),
    )
    .returning({ agentId: conversationAgents.agentId });

  return closed[0]?.agentId ?? null;
}

/**
 * Begin a custody period for `agentId`.
 *
 * The escalation context moves from the conversation onto the ownership row and
 * is cleared from `conversations`: once somebody owns the conversation, "why was
 * this escalated" belongs to their custody period, and leaving it on the
 * conversation would make the NEXT escalation indistinguishable from this one.
 *
 * @returns false when the partial unique index rejected the insert — another
 *   agent opened a row in the same instant. The caller decides what to tell
 *   them; it must not be reported as a failure of their own action if the
 *   custody write itself succeeded.
 */
export async function openOwnership(input: {
  conversationId: string;
  agentId: string;
  /** Who granted custody — the agent themselves for Claim and takeover. */
  assignedBy: string | null;
  escalation?: OwnershipEscalationSnapshot | null;
}): Promise<boolean> {
  const db = getDb();
  const escalation = input.escalation ?? null;

  try {
    await db.insert(conversationAgents).values({
      conversationId: input.conversationId,
      agentId: input.agentId,
      assignedBy: input.assignedBy,
      escalationSummary: escalation?.escalationSummary ?? null,
      escalationReason: escalation?.escalationReason ?? null,
      escalationConfidence: toConfidencePercent(escalation?.escalationConfidence),
      escalatedAt: escalation?.escalatedAt ?? null,
    });
  } catch (error) {
    // 23505 = unique_violation on idx_conversation_agents_active. Someone else
    // won the race; their row is the true one and ours would have been a
    // duplicate owner, so drop it rather than overwrite theirs.
    if (isUniqueViolation(error)) return false;
    throw error;
  }

  if (escalation?.escalatedAt) {
    await db
      .update(conversations)
      .set({
        escalationSummary: null,
        escalationReason: null,
        escalationConfidence: null,
        escalatedAt: null,
      })
      .where(eq(conversations.id, input.conversationId));
  }

  return true;
}

function isUniqueViolation(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    (error as { code?: unknown }).code === "23505"
  );
}

/**
 * Hand every conversation `agentId` still owns in `teamIds` back to the queue.
 *
 * Ending someone's membership or agent duty must not leave a customer talking
 * to a chair: the chat worker re-checks eligibility on every message
 * (authorizeAgentForPresence), so the moment their assignment row goes the
 * former owner is refused with a 403 and the conversation sits `assigned` to
 * somebody who cannot answer it. The queue watchdog only supervises `queued`
 * entries, so nothing would ever rescue it.
 *
 * Same handover the agent's own Release button performs — back to `queued`
 * with a fresh wait window and a fresh alert for the rest of the team, AI still
 * off — but performed FOR them by a manager, so it is not gated on
 * conversations.manage; every caller has already cleared the members rank
 * guard. Best-effort by design: the Postgres write is the source of truth and
 * the worker calls are the live notification, so a worker that is down never
 * blocks the removal.
 */
export async function releaseAgentConversations(
  agentId: string,
  teamIds: string[],
): Promise<number> {
  if (teamIds.length === 0) return 0;

  const db = getDb();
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
        eq(conversations.assignedAgentId, agentId),
        inArray(conversations.teamId, teamIds),
        inArray(conversations.status, RELEASABLE_STATUSES),
      ),
    )
    .returning({
      id: conversations.id,
      teamId: conversations.teamId,
      reason: conversations.escalationReason,
    });

  for (const conversation of released) {
    try {
      await closeOpenOwnership(conversation.id);
      await releaseConversationAssignment(
        conversation.teamId,
        conversation.id,
        agentId,
      );
      await enqueueConversationForClaim(
        conversation.teamId,
        conversation.id,
        conversation.reason ??
          "The agent handling this chat was removed — waiting for someone to take over",
      );
    } catch (error) {
      console.error(
        "[conversations] releaseAgentConversations failed to requeue",
        conversation.id,
        error,
      );
    }
  }

  return released.length;
}
