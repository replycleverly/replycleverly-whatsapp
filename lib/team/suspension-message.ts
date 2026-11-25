/**
 * The one sentence a platform suspension is explained with, shared by the
 * server rejections and by the client controls that go inert because of it.
 *
 * It lives in its own module (no `server-only`) so a client component can
 * import the exact string the server action returns — the UI reason and the
 * refusal must never drift apart. Server code imports it from
 * `lib/team/suspension`, which re-exports it alongside the queries.
 */
export const TEAM_SUSPENDED_BY_ADMIN_MESSAGE =
  "This business has been suspended by the administrator. Please contact the administrator to restore access.";

/** `teams.status` value the admin app writes to suspend one business. */
export const ADMIN_SUSPENDED_STATUS = "SUSPENDED_BY_ADMIN" as const;
