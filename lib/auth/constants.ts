/** Minimum password length for auth and team member creation. */
export const MIN_PASSWORD_LENGTH = 8;

/**
 * Step-up page for a session that still owes its second factor.
 *
 * Sign-in issues an `aal1` session even when the user has a verified TOTP
 * factor — Supabase only promotes a session to `aal2` when a factor is
 * actually challenged. Until that happens the Auth API rejects password
 * changes and factor removal with `insufficient_aal`, so every entry point
 * routes an aal1-with-factor session through here first.
 *
 * Lives in this client-safe module (not lib/auth/mfa.ts, which is
 * `server-only`) because the login form needs it too.
 */
export const MFA_CHALLENGE_PATH = "/auth/mfa";

/** Where the challenge sends a user who arrived without a `next` param. */
export const MFA_DEFAULT_NEXT_PATH = "/dashboard";

/**
 * Terminal screen for a session whose organization has been deleted
 * (organizations.is_deleted — see lib/org/deletion.ts).
 *
 * The owner's auth user is gone, but every OTHER member of the org still holds
 * a valid Supabase session. Bouncing them to /auth/login would work — the
 * dashboard refuses them either way — but it explains nothing and they can
 * walk straight back into the same redirect. This page tells them what
 * happened and signs the dead session out. Under /auth so the proxy's login
 * gate leaves it reachable.
 */
export const ACCOUNT_DELETED_PATH = "/auth/account-deleted";

/**
 * `next` rides in the query string, so treat it as untrusted: only a plain
 * same-origin path survives. Protocol-relative values (`//evil.example`) would
 * otherwise turn the step-up into an open redirect.
 */
export function safeNextPath(value: string | null | undefined): string {
  if (!value || !value.startsWith("/") || value.startsWith("//")) {
    return MFA_DEFAULT_NEXT_PATH;
  }

  return value;
}

/** `/auth/mfa?next=…` for a caller that knows where the user was headed. */
export function mfaChallengeUrl(next?: string | null): string {
  return `${MFA_CHALLENGE_PATH}?next=${encodeURIComponent(safeNextPath(next))}`;
}
