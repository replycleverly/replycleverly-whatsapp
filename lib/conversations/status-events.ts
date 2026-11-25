import "server-only";

import { asc, eq, inArray } from "drizzle-orm";

import { getDb } from "@/lib/db";
import { conversationStatusEvents, userProfile } from "@/lib/db/schema";
import type { ConversationStatusEventWithActor } from "@/lib/conversations/format";

/** The lifecycle transitions the thread marks. See the migration header. */
export type ConversationStatusEventKind = "resolved" | "reopened";

/**
 * Which writer may record an event from application code. 'backfill' is absent
 * on purpose — it is written only by the migration's reconstruction, and the
 * marker's wording depends on that staying true.
 */
export type ConversationStatusEventSource =
  | "dashboard"
  | "idle_timeout"
  | "csat_rating"
  | "idle_cron";

/**
 * Append a lifecycle event.
 *
 * Call this ONLY when the status actually changed — the caller owns that check,
 * because "resolve an already-resolved conversation" is a no-op that must not
 * leave a second marker in the thread. The insert is deliberately not fatal:
 * losing a marker is worth far less than failing the resolve that the agent
 * just asked for, so failures are swallowed after logging.
 */
export async function recordConversationStatusEvent(input: {
  conversationId: string;
  status: ConversationStatusEventKind;
  source: ConversationStatusEventSource;
  actorId?: string | null;
}): Promise<void> {
  try {
    await getDb().insert(conversationStatusEvents).values({
      conversationId: input.conversationId,
      status: input.status,
      source: input.source,
      actorId: input.actorId ?? null,
    });
  } catch (error) {
    console.error("Failed to record conversation status event", error);
  }
}

/**
 * Events for the conversations currently in view, oldest first, grouped by
 * conversation so the thread can merge them into its message timeline.
 *
 * The actor is joined here rather than looked up alongside the message senders:
 * an agent who resolved a conversation need not have written any of its
 * messages, so their profile would otherwise not be in that map at all. LEFT
 * JOIN because the actor is NULL for every worker-driven close, and because
 * actor_id is ON DELETE SET NULL — a deleted account leaves the event behind.
 *
 * Degrades to "no markers" rather than throwing: the markers are an annotation
 * on the thread, and an environment that has the build but not yet the
 * migration should still be able to read its inbox.
 */
export async function getStatusEventsByConversation(
  conversationIds: string[],
): Promise<Map<string, ConversationStatusEventWithActor[]>> {
  const grouped = new Map<string, ConversationStatusEventWithActor[]>();
  if (conversationIds.length === 0) return grouped;

  try {
    const rows = await getDb()
      .select({
        id: conversationStatusEvents.id,
        conversationId: conversationStatusEvents.conversationId,
        status: conversationStatusEvents.status,
        source: conversationStatusEvents.source,
        createdAt: conversationStatusEvents.createdAt,
        actorId: conversationStatusEvents.actorId,
        actorDisplayName: userProfile.displayName,
        actorEmailId: userProfile.emailId,
      })
      .from(conversationStatusEvents)
      .leftJoin(
        userProfile,
        eq(userProfile.id, conversationStatusEvents.actorId),
      )
      .where(inArray(conversationStatusEvents.conversationId, conversationIds))
      .orderBy(asc(conversationStatusEvents.createdAt));

    for (const row of rows) {
      const existing = grouped.get(row.conversationId) ?? [];
      existing.push({
        id: row.id,
        conversationId: row.conversationId,
        status: row.status,
        source: row.source,
        createdAt: row.createdAt,
        actorId: row.actorId,
        // Only present when the join actually matched; emailId is NOT NULL on
        // the profile, so a matched row always has enough to name the agent.
        actor:
          row.actorEmailId !== null
            ? { displayName: row.actorDisplayName, emailId: row.actorEmailId }
            : null,
      });
      grouped.set(row.conversationId, existing);
    }
  } catch (error) {
    console.error("Failed to load conversation status events", error);
  }

  return grouped;
}
