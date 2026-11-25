import "server-only";

import { createHmac } from "node:crypto";

import { dualhookUrlSecret } from "./config";

/**
 * Per-team Webhook-Override credentials for Dualhook onboarding.
 *
 * Under Dualhook's Embedded Signup, Meta signs the inbound message webhook with
 * DUALHOOK's Meta app secret — which we never hold — so X-Hub-Signature-256 is
 * NOT verifiable by us (Dualhook's own guidance). We restore an auth factor we
 * DO control: an unguessable per-team token embedded in the `webhookOverrideUrl`
 * we register with Dualhook. The chat worker checks that token (the `?dht=`
 * query param) on every POST and rejects on mismatch — see
 * workers/rc-widget-websocket/routes/channel-webhook.ts.
 *
 * Both tokens are derived deterministically from the team id + DUALHOOK_URL_SECRET
 * so they are STABLE per team/WABA. Webhook Override is WABA-level: every phone
 * number under one WABA must share the same override URL + verify token, or
 * Dualhook returns `waba_webhook_conflict`. Deriving from the team id gives that
 * stability for free (a team's numbers share one pair) and means nothing extra to
 * store — though we DO also persist both tokens in the connection's Vault secret
 * so the worker can verify without knowing DUALHOOK_URL_SECRET.
 *
 * Domain-separated so the GET-handshake token and the POST-URL token differ.
 */

function deriveToken(secret: string, purpose: string, teamId: string): string {
  return createHmac("sha256", secret)
    .update(`dualhook:${purpose}:${teamId}`)
    .digest("base64url");
}

/** Turn NEXT_PUBLIC_WEBSOCKET_URL (ws/wss/http/https) into the https worker base. */
function workerHttpBase(): string {
  const base = process.env.NEXT_PUBLIC_WEBSOCKET_URL ?? "";
  const httpBase = base.startsWith("ws://")
    ? base.replace("ws://", "http://")
    : base.startsWith("wss://")
      ? base.replace("wss://", "https://")
      : base;
  return httpBase.replace(/\/$/, "");
}

export type DualhookTenantWebhook = {
  /** hub.verify_token the worker's GET handshake matches (stored in Vault too). */
  verifyToken: string;
  /** Secret token embedded in the override URL; the worker checks `?dht=` against it. */
  urlToken: string;
  /** The full webhookOverrideUrl we register with Dualhook (carries `?dht=`). */
  overrideUrl: string;
};

export function dualhookTenantWebhook(teamId: string): DualhookTenantWebhook {
  const secret = dualhookUrlSecret();
  if (!secret) throw new Error("Dualhook is not configured (DUALHOOK_URL_SECRET).");
  const base = workerHttpBase();
  if (!base) {
    throw new Error("NEXT_PUBLIC_WEBSOCKET_URL is not set — cannot build the webhook URL.");
  }
  const verifyToken = deriveToken(secret, "verify", teamId);
  const urlToken = deriveToken(secret, "url", teamId);
  const overrideUrl = `${base}/channels/whatsapp?dht=${urlToken}`;
  return { verifyToken, urlToken, overrideUrl };
}
