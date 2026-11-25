/**
 * The waiting-customer alert: which waits are still live, and which toast
 * belongs to which conversation.
 *
 * A customer who asks for a human RINGS UNTIL SOMEBODY TAKES THEM — the
 * dashboard repeats the sound every few seconds rather than chiming once. The
 * ringing has to end by itself, though, and the browser is told the wait is
 * over in three ways, from most to least prompt:
 *
 *   1. `conversation_unqueued` — the chat worker's dispatcher says the entry
 *      left the queue (claimed by anyone, resolved, or timed out into a
 *      ticket).
 *   2. The claim made in this browser, which needs no round trip.
 *   3. Staleness, computed here: the dispatcher re-alerts a still-waiting
 *      conversation every couple of minutes, so a wait that has not been
 *      re-alerted for longer than that is over as far as this browser can tell.
 *
 * (3) is the backstop that keeps the alert bounded when (1) cannot arrive — a
 * chat worker deployed before the unqueue frame existed, a dropped socket, a
 * machine that was asleep. Without it a single missed frame would ring forever.
 */

/** The `conversation_queued` frame, as the dashboard sees it. */
export type QueueAlertFrame = {
  /** Conversation id (the websocket layer aliases every id spelling to this). */
  convId?: string;
  /** This individual alert — re-stamped on every re-alert. */
  alerted_at?: number | string;
};

/**
 * Stop ringing for a conversation this long after its last alert.
 *
 * Comfortably over the dispatcher's 2-minute re-alert interval
 * (RE_ALERT_INTERVAL_MS in workers/rc-widget-websocket/src/agent-dispatcher.ts):
 * a live wait is re-alerted well inside this window, so only a wait that has
 * really ended goes quiet for this long. Raising the dispatcher's interval
 * without raising this would cut every alert short between nudges.
 */
export const ALERT_STALE_AFTER_MS = 3 * 60_000;

/**
 * The id of the toast raised for a conversation. Stable per CONVERSATION, not
 * per alert, so a re-alert refreshes the toast in place instead of stacking a
 * new one every two minutes — and so the claiming agent can dismiss it by id.
 */
export function queueAlertToastId(conversationId: string): string {
  return `queue-alert:${conversationId}`;
}

/**
 * When this alert was raised, in epoch ms. The worker sends a number, but a
 * frame that has been through JSON round-trips elsewhere can carry an ISO
 * string, and a frame from an older worker may carry nothing at all.
 *
 * Anything unreadable falls back to `now` — treating an alert we cannot date as
 * fresh keeps it ringing, which is the safe direction for "a customer is
 * waiting" (the alternative silently drops the alert).
 */
export function alertedAtMs(frame: QueueAlertFrame, now: number): number {
  const raw = frame.alerted_at;
  if (typeof raw === "number" && Number.isFinite(raw)) return raw;
  if (typeof raw === "string") {
    const parsed = new Date(raw).getTime();
    if (Number.isFinite(parsed)) return parsed;
  }
  return now;
}

/**
 * Drop every wait whose alerts have stopped coming, and say which went.
 *
 * `waiting` maps conversation id → the time of that conversation's most recent
 * alert; it is MUTATED here (the caller holds it in a ref across renders). The
 * returned ids are the ones whose toast the caller should now dismiss.
 */
export function pruneStaleWaits(
  waiting: Map<string, number>,
  now: number,
  staleAfterMs: number = ALERT_STALE_AFTER_MS,
): string[] {
  const cutoff = now - staleAfterMs;
  const dropped: string[] = [];

  for (const [conversationId, alertedAt] of waiting) {
    if (alertedAt < cutoff) {
      waiting.delete(conversationId);
      dropped.push(conversationId);
    }
  }

  return dropped;
}
