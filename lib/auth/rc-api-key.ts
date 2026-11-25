import { timingSafeEqual } from "node:crypto";

/**
 * Server-to-server authentication with the platform key (`RC_API_KEY`, header
 * `x-rc-api-key`) — the same secret the chat worker, the email worker and the
 * public marketing website share, so one value is configured everywhere.
 *
 * It authenticates a TRUSTED SERVER, never a person: the caller has no session,
 * no org and no permissions, so a route that accepts the key must still enforce
 * every business rule itself and expose only what an anonymous visitor may see.
 *
 * Three outcomes, so a route can keep its session auth for browsers:
 *   "absent"        no header was sent  → fall through to session auth
 *   "valid"         header matches      → trusted server
 *   "invalid"       header sent but wrong → reject (never fall back to a session)
 *   "unconfigured"  header sent but this deploy has no RC_API_KEY → reject (503)
 */
export const RC_API_KEY_HEADER = "x-rc-api-key";

export type RcApiKeyCheck = "absent" | "valid" | "invalid" | "unconfigured";

export function checkRcApiKey(req: Request): RcApiKeyCheck {
  const provided = req.headers.get(RC_API_KEY_HEADER)?.trim();
  if (!provided) return "absent";

  const expected = process.env.RC_API_KEY?.trim();
  if (!expected) return "unconfigured";

  const a = Buffer.from(expected);
  const b = Buffer.from(provided);
  return a.length === b.length && timingSafeEqual(a, b) ? "valid" : "invalid";
}
