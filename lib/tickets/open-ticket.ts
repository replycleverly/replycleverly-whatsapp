import "server-only";

import { and, asc, eq, inArray, ne } from "drizzle-orm";

import { getDb } from "@/lib/db";
import { tickets } from "@/lib/db/schema";

/**
 * A conversation has at most ONE open ticket at a time — whoever raises it (the
 * AI, the queue watchdog, an agent by hand). "Open" is OPEN or PENDING and not
 * soft-deleted. The database enforces it with a partial unique index; the
 * helpers here are how the dashboard's writers reuse the existing ticket, or
 * refuse with a reason, before they ever reach it. The chat worker applies the
 * same rule (workers/rc-widget-websocket/utils/agent-wait-timeout.ts).
 */
export const ONE_OPEN_TICKET_INDEX = "tickets_one_open_per_conversation";

const OPEN_STATUSES = ["OPEN", "PENDING"] as const;

/**
 * The open ticket already attached to a conversation, oldest first, or null.
 * `exceptTicketId` skips a ticket that is itself about to change status, so
 * reopening one ticket is judged against the OTHERS.
 */
export async function findOpenTicketForConversation(
  teamId: string,
  conversationId: string,
  opts: { exceptTicketId?: string } = {},
): Promise<{ id: string; reference: string | null } | null> {
  const [row] = await getDb()
    .select({ id: tickets.id, reference: tickets.reference })
    .from(tickets)
    .where(
      and(
        eq(tickets.teamId, teamId),
        eq(tickets.conversationId, conversationId),
        eq(tickets.isDeleted, false),
        inArray(tickets.status, [...OPEN_STATUSES]),
        opts.exceptTicketId ? ne(tickets.id, opts.exceptTicketId) : undefined,
      ),
    )
    .orderBy(asc(tickets.createdAt))
    .limit(1);
  return row ?? null;
}

/** The refusal shown to the agent — plain wording, no internals. */
export function oneOpenTicketMessage(reference: string | null): string {
  return reference
    ? `This conversation already has an open ticket (${reference}). Resolve or close it before opening another.`
    : "This conversation already has an open ticket. Resolve or close it before opening another.";
}

/**
 * True when a write failed because it would have left the conversation with two
 * open tickets — the race the pre-check cannot close on its own. Drizzle wraps
 * the driver error, so the Postgres code can sit on `cause`.
 */
export function isOneOpenTicketConflict(error: unknown): boolean {
  const layers: unknown[] = [
    error,
    (error as { cause?: unknown } | null)?.cause,
  ];
  return layers.some((layer) => {
    if (!layer || typeof layer !== "object") return false;
    const e = layer as {
      code?: unknown;
      constraint_name?: unknown;
      message?: unknown;
    };
    if (e.code !== "23505") return false;
    return (
      e.constraint_name === ONE_OPEN_TICKET_INDEX ||
      (typeof e.message === "string" &&
        e.message.includes(ONE_OPEN_TICKET_INDEX))
    );
  });
}
