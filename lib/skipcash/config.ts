import "server-only";

/**
 * SkipCash configuration, resolved from the environment.
 *
 * Required secrets (set in the app environment; never commit):
 *   SKIPCASH_API_URL      Base API URL, no trailing slash.
 *                         dev/sandbox: https://dev.skipcash.app
 *                         production:  https://api.skipcash.app
 *   SKIPCASH_KEY_ID       Merchant Key ID (public id of the signing key).
 *   SKIPCASH_KEY_SECRET   Merchant Key Secret — signs request Authorization
 *                         headers (HMAC-SHA256). Keep secret.
 *   SKIPCASH_WEBHOOK_KEY  Webhook Key — SkipCash signs inbound webhook
 *                         Authorization headers with this. Keep secret.
 *
 * Recurring MIT charges are driven by the daily /api/cron/billing route (see
 * lib/billing/skipcash-billing.ts), which reads the same secrets plus
 * CRON_SECRET from this environment.
 */

export type SkipCashConfig = {
  apiUrl: string;
  keyId: string;
  keySecret: string;
  webhookKey: string;
  clientId: string;
};

function env(name: string): string {
  return process.env[name]?.trim() ?? "";
}

/** True when the create-payment path (API url + signing key) is configured. */
export function hasSkipCash(): boolean {
  return Boolean(env("SKIPCASH_API_URL") && env("SKIPCASH_KEY_ID") && env("SKIPCASH_KEY_SECRET"));
}

/** True when inbound webhooks can be verified (webhook key present). */
export function hasSkipCashWebhookKey(): boolean {
  return Boolean(env("SKIPCASH_WEBHOOK_KEY"));
}

/** Public base URL of this app, no trailing slash; null when not configured. */
function siteBase(): string | null {
  const base = env("NEXT_PUBLIC_SITE_URL") || env("NEXT_PUBLIC_APP_URL");
  return base ? base.replace(/\/+$/, "") : null;
}

/**
 * Absolute URL of our webhook route, sent as `WebhookUrl` on create-payment so
 * it takes priority over the Merchant Portal setting. Null when no site URL is
 * configured — the field is then omitted and the portal-configured URL applies.
 */
export function skipCashWebhookUrl(): string | null {
  const base = siteBase();
  return base ? `${base}/api/skipcash/webhook` : null;
}

/**
 * Absolute URL the customer lands on after the hosted payment page, sent as
 * `ReturnUrl` on create-payment. Points at the payment-status page, which
 * re-fetches the payment from SkipCash (the source of truth) and shows the
 * outcome. Null when no site URL is configured — the field is then omitted.
 */
export function skipCashReturnUrl(): string | null {
  const base = siteBase();
  return base ? `${base}/dashboard/settings/billing/return` : null;
}

/**
 * Resolve the full config, throwing when a required value is missing. Only ever
 * called from billing code that actually talks to SkipCash — never at import
 * time, so unrelated routes never require these to be set.
 */
export function getSkipCashConfig(): SkipCashConfig {
  const apiUrl = env("SKIPCASH_API_URL").replace(/\/+$/, "");
  const keyId = env("SKIPCASH_KEY_ID");
  const keySecret = env("SKIPCASH_KEY_SECRET");
  const webhookKey = env("SKIPCASH_WEBHOOK_KEY");
  const clientId = env("SKIPCASH_CLIENT_ID");
  if (!apiUrl || !keyId || !keySecret || !webhookKey || !clientId) {
    throw new Error(
      "SkipCash is not configured. Set SKIPCASH_API_URL, SKIPCASH_KEY_ID, SKIPCASH_KEY_SECRET, SKIPCASH_WEBHOOK_KEY, and SKIPCASH_CLIENT_ID.",
    );
  }
  return { apiUrl, keyId, keySecret, webhookKey, clientId };
}
