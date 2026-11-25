import "server-only";

/**
 * Dualhook Platform configuration + guards. Dualhook is the temporary WhatsApp
 * onboarding backend: it runs Meta's Embedded Signup for a tenant, configures
 * Webhook Override so message webhooks go Meta -> our worker directly, and hands
 * us the tenant's Cloud API access token via reveal-secrets. The token is stored
 * in the SAME Supabase Vault secret the chat worker already reads — Dualhook is
 * NOT in the message hot path (same principle as Nango). See
 * lib/channels/DUALHOOK-PLAN.md / DUALHOOK-IMPLEMENTATION.md.
 *
 * Env:
 *   DUALHOOK_API_BASE        REST base, e.g. https://api.dualhook.com (defaulted).
 *   DUALHOOK_API_KEY         Bearer key for the Platform API.
 *   DUALHOOK_LIFECYCLE_SECRET  HMAC key to verify X-Dualhook-Signature on the
 *                            lifecycle webhook we receive.
 *   DUALHOOK_URL_SECRET      Server secret used to derive the per-team override
 *                            URL token + verify token (see tenant-webhook.ts).
 *
 * Whether the one-click UI is offered is `integration_providers.auth_mode` in
 * the database; the server action still guards on these keys.
 */

const DEFAULT_BASE = "https://api.dualhook.com";

export function dualhookApiBase(): string {
  return (process.env.DUALHOOK_API_BASE || DEFAULT_BASE).replace(/\/$/, "");
}

export function dualhookApiKey(): string | null {
  return process.env.DUALHOOK_API_KEY?.trim() || null;
}

export function dualhookLifecycleSecret(): string | null {
  return process.env.DUALHOOK_LIFECYCLE_SECRET?.trim() || null;
}

export function dualhookUrlSecret(): string | null {
  return process.env.DUALHOOK_URL_SECRET?.trim() || null;
}

/** True when the backend has everything needed to onboard + verify via Dualhook. */
export function isDualhookConfigured(): boolean {
  return Boolean(dualhookApiKey() && dualhookUrlSecret());
}
