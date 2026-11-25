/**
 * The one place that builds and reads a `tstzrange` literal.
 *
 * Every slot is half-open `[start, end)`: the 3:00–3:30 and 3:30–4:00 slots do
 * NOT overlap, which is exactly what the `appointments_no_overlap` exclusion
 * constraint needs to be true. Writing a closed range here would make every
 * back-to-back appointment collide and the feature would look broken in a way
 * that is very hard to trace back to one bracket.
 *
 * Pure, so it is shared by server actions and client rendering alike.
 */

/** A `[start,end)` tstzrange literal for Postgres. */
export function toSlotRange(startsAt: Date, endsAt: Date): string {
  return `[${startsAt.toISOString()},${endsAt.toISOString()})`;
}

/** The end of a slot that starts at `startsAt` and runs `minutes` long. */
export function slotEndFor(startsAt: Date, minutes: number): Date {
  return new Date(startsAt.getTime() + minutes * 60_000);
}

/**
 * Read a `tstzrange` as Postgres prints it, e.g.
 * `["2026-09-21 15:00:00+00","2026-09-21 15:30:00+00")`. Returns null for an
 * empty or unparseable range rather than throwing — a malformed row must not
 * take down a whole list query.
 */
export function parseSlotRange(
  range: string | null | undefined,
): { startsAt: Date; endsAt: Date } | null {
  if (!range) return null;

  const body = range.slice(1, -1);
  const parts = splitRangeBounds(body);
  if (!parts) return null;

  const startsAt = parseBound(parts[0]);
  const endsAt = parseBound(parts[1]);
  if (!startsAt || !endsAt) return null;

  return { startsAt, endsAt };
}

/** Split on the bound separator, ignoring commas inside quoted timestamps. */
function splitRangeBounds(body: string): [string, string] | null {
  let inQuotes = false;

  for (let i = 0; i < body.length; i += 1) {
    const char = body[i];
    if (char === '"') {
      inQuotes = !inQuotes;
      continue;
    }
    if (char === "," && !inQuotes) {
      return [body.slice(0, i), body.slice(i + 1)];
    }
  }

  return null;
}

function parseBound(raw: string): Date | null {
  const trimmed = raw.trim().replace(/^"|"$/g, "");
  if (!trimmed) return null;

  // Postgres prints "2026-09-21 15:00:00+00"; JS wants the T separator, and a
  // bare "+00" is not a zone offset it accepts.
  const normalized = trimmed
    .replace(" ", "T")
    .replace(/([+-])(\d{2})$/, "$1$2:00");

  const parsed = new Date(normalized);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

/**
 * The dedupe key for a booking. Derived from the conversation and the exact
 * slot, so a conversation that retries its confirmation — a double tap, a
 * dropped websocket, a replayed webhook — writes one appointment rather than
 * two. Manual bookings have no conversation, so they key off the calendar
 * instead and rely on the overlap constraint for the rest.
 */
export function buildIdempotencyKey(input: {
  conversationId?: string | null;
  calendarId: string;
  startsAt: Date;
}): string {
  const scope = input.conversationId
    ? `conv:${input.conversationId}`
    : `cal:${input.calendarId}`;
  return `${scope}@${input.startsAt.toISOString()}`;
}

/** Postgres raises 23P01 when the exclusion constraint rejects an insert. */
export const EXCLUSION_VIOLATION = "23P01";
/** …and 23505 for the idempotency unique. */
export const UNIQUE_VIOLATION = "23505";

/** True when an error is the overlap constraint firing (the slot was taken). */
export function isOverlapViolation(error: unknown): boolean {
  return getPgCode(error) === EXCLUSION_VIOLATION;
}

/** True when an error is the idempotency key firing (a duplicate submit). */
export function isDuplicateBooking(error: unknown): boolean {
  return getPgCode(error) === UNIQUE_VIOLATION;
}

/**
 * Drizzle wraps the driver's error in a DrizzleQueryError and keeps the
 * PostgresError on `cause`, so the SQLSTATE is one level down. Walk the chain
 * rather than reading `.code` off the wrapper — that read is what made every
 * constraint hit surface as "please try again" instead of "that time was
 * just taken".
 */
function getPgCode(error: unknown): string | null {
  let current: unknown = error;
  for (let depth = 0; depth < 5 && current && typeof current === "object"; depth++) {
    const code = (current as { code?: unknown }).code;
    if (typeof code === "string") return code;
    current = (current as { cause?: unknown }).cause;
  }
  return null;
}
