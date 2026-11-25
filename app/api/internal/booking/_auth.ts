import { timingSafeEqual } from "node:crypto";

/**
 * Shared secret between the dashboard and the chat worker (`RC_API_KEY`,
 * header `X-RC-API-KEY`) — the same one /api/internal/ticket-alert uses.
 *
 * This authenticates the WORKER, never a person. The visitor it acts for has
 * no session and no permission, which is exactly why every booking rule still
 * runs server-side inside lib/booking/intake.ts: a leaked key must not be able
 * to book past a closed business, a paused doctor or an occupied slot.
 */
export const RC_API_KEY_HEADER = "X-RC-API-KEY";

export function isAuthorized(req: Request): boolean {
  const expected = process.env.RC_API_KEY?.trim();
  if (!expected) return false;

  const provided = req.headers.get(RC_API_KEY_HEADER)?.trim() ?? "";
  if (!provided) return false;

  const a = Buffer.from(expected);
  const b = Buffer.from(provided);
  return a.length === b.length && timingSafeEqual(a, b);
}

export const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
