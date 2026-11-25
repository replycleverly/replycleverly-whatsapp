/**
 * Pure rules for the campaign engine (no imports; tested under plain node).
 *   - how a Meta delivery status moves a recipient forward (never backward)
 *   - scheduling in the client's own time zone
 *   - report maths (rates)
 */

/* ───────────────────────── delivery status ordering ───────────────────────── */

const RANK: Record<string, number> = {
  queued: 0, sending: 1, unknown: 1, sent: 2, delivered: 3, read: 4,
};

export type MetaMessageStatus = "sent" | "delivered" | "read" | "failed" | "played" | string;

export type StatusDecision =
  | { apply: false }
  | { apply: true; status: "sent" | "delivered" | "read" | "failed" };

/**
 * Meta delivers status webhooks at least once and not always in order (a `read`
 * can arrive before the `delivered` it implies). A recipient only ever moves
 * FORWARD: sent -> delivered -> read. A `failed` for a message that has already
 * been delivered or read is stale and ignored. An `unknown` send (we never saw
 * Meta's answer) is resolved by whatever status arrives first.
 */
export function decideStatus(current: string, incoming: MetaMessageStatus): StatusDecision {
  if (incoming === "failed") {
    if ((RANK[current] ?? 0) >= RANK.delivered) return { apply: false };
    if (current === "failed" || current === "skipped") return { apply: false };
    return { apply: true, status: "failed" };
  }
  if (incoming !== "sent" && incoming !== "delivered" && incoming !== "read") {
    return { apply: false }; // "played" (voice) and anything new: ignore
  }
  if (current === "failed" || current === "skipped") return { apply: false };
  if ((RANK[incoming] ?? 0) <= (RANK[current] ?? 0) && current !== "unknown") return { apply: false };
  return { apply: true, status: incoming };
}

/** Which timestamp columns a status sets ("read" implies it was delivered). */
export function timestampColumns(status: "sent" | "delivered" | "read" | "failed"): ("sentAt" | "deliveredAt" | "readAt")[] {
  switch (status) {
    case "sent": return ["sentAt"];
    case "delivered": return ["sentAt", "deliveredAt"];
    case "read": return ["sentAt", "deliveredAt", "readAt"];
    default: return [];
  }
}

/* ───────────────────────────── time zones ───────────────────────────── */

export function isValidTimeZone(tz: string): boolean {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

function offsetMs(ts: number, tz: string): number {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: tz, hourCycle: "h23",
    year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit",
  }).formatToParts(new Date(ts));
  const get = (t: string) => Number(parts.find((p) => p.type === t)?.value);
  const asUtc = Date.UTC(get("year"), get("month") - 1, get("day"), get("hour"), get("minute"), get("second"));
  return asUtc - Math.floor(ts / 1000) * 1000;
}

/**
 * "2026-12-01" + "10:00" entered in `tz` -> the real UTC instant. Handles DST by
 * resolving the offset twice. null when the date/time/zone is not valid.
 */
export function zonedTimeToUtc(date: string, time: string, tz: string): Date | null {
  const d = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  const t = /^(\d{2}):(\d{2})$/.exec(time);
  if (!d || !t || !isValidTimeZone(tz)) return null;
  const [y, m, day, hh, mm] = [d[1], d[2], d[3], t[1], t[2]].map(Number);
  if (m < 1 || m > 12 || day < 1 || day > 31 || hh > 23 || mm > 59) return null;
  const guess = Date.UTC(y, m - 1, day, hh, mm);
  if (new Date(guess).getUTCDate() !== day) return null; // e.g. 31 Feb
  let utc = guess - offsetMs(guess, tz);
  utc = guess - offsetMs(utc, tz);
  return new Date(utc);
}

/* ───────────────────────────── report maths ───────────────────────────── */

export type FunnelCounts = {
  total: number;
  skipped: number;
  queued: number;
  sent: number; // accepted by Meta (includes delivered + read)
  delivered: number; // includes read
  read: number;
  failed: number;
  unknown: number;
  replied: number;
  clicked: number;
  optedOut: number;
};

/** Percentage 0-100 with one decimal; 0 when the denominator is 0. */
export function pct(part: number, whole: number): number {
  return whole > 0 ? Math.round((part / whole) * 1000) / 10 : 0;
}

/**
 * Funnel rates. Delivered/read rates are measured against messages Meta
 * accepted (`sent`), so a failed send never drags a read rate down.
 */
export function funnelRates(c: FunnelCounts) {
  return {
    deliveredRate: pct(c.delivered, c.sent),
    readRate: pct(c.read, c.sent),
    replyRate: pct(c.replied, c.sent),
    clickRate: pct(c.clicked, c.sent),
    failedRate: pct(c.failed, Math.max(c.total - c.skipped, 0)),
    optOutRate: pct(c.optedOut, c.sent),
  };
}

/* ───────────────────────────── retargeting ───────────────────────────── */

/**
 * Re-engage the audience of a PAST campaign by what happened to each person. The
 * SQL for each value lives in audience.ts (a closed whitelist - the value is never
 * interpolated); this list is what the wizard shows.
 */
export const RETARGET_SEGMENTS = [
  { value: "not_read", label: "Didn't read it", hint: "Delivered or sent, but never opened" },
  { value: "not_delivered", label: "Didn't receive it", hint: "Failed, unconfirmed, or still not delivered" },
  { value: "failed", label: "Failed to send", hint: "Meta rejected the message" },
  { value: "read_not_clicked", label: "Read it but didn't click", hint: "Opened the message, no button or link tap" },
  { value: "not_clicked", label: "Didn't click", hint: "Received it, no button or link tap" },
  { value: "clicked", label: "Clicked a button or link", hint: "Your most interested customers" },
  { value: "replied", label: "Replied", hint: "Wrote back to the campaign" },
  { value: "not_replied", label: "Didn't reply", hint: "Received it, no reply" },
] as const;

export type RetargetSegment = (typeof RETARGET_SEGMENTS)[number]["value"];

export function isRetargetSegment(v: unknown): v is RetargetSegment {
  return RETARGET_SEGMENTS.some((s) => s.value === v);
}
