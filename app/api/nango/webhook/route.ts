import { NextResponse } from "next/server";

import { isDbConfigured } from "@/lib/db";
import {
  markNangoConnectionAuthFailed,
  remirrorNangoConnection,
} from "@/lib/channels/nango-mirror";
import {
  isNangoConfigured,
  verifyNangoWebhookSignature,
} from "@/lib/channels/nango";

/**
 * Nango webhook receiver — the "keep Vault fresh" half of the Auth-only channel
 * integration. Nango owns OAuth + token refresh for the Meta channels; when it
 * (re)issues a token it POSTs here, and we re-derive the provider token and
 * mirror it back into the SAME Supabase Vault secret the chat worker already
 * reads. The worker never talks to Nango — this route is the only bridge.
 *
 * Trust: the `X-Nango-Hmac-Sha256` header is HMAC-SHA256(signingKey, body) hex,
 * where `signingKey` is the environment's Webhook signing key
 * (NANGO_WEBHOOK_SECRET). Nango hashes the exact string it sends, so we verify
 * over the RAW body (`req.text()`) — never a re-serialized copy, whose key order
 * could differ and fail the check. Unsigned/mismatched → 401, no side effects.
 *
 * Needs Node (crypto + Drizzle + Vault), so opt out of the edge runtime.
 */
export const runtime = "nodejs";

/** Auth webhooks carry the connection that was created/refreshed. */
type NangoAuthWebhook = {
  type?: string;
  operation?: string;
  success?: boolean;
  connectionId?: string;
  providerConfigKey?: string;
  /** Present on failures (`success: false`) — Nango's reason for the failure. */
  error?: { type?: string; description?: string };
};

export async function POST(req: Request): Promise<Response> {
  if (!isNangoConfigured() || !isDbConfigured()) {
    // Not wired up in this environment — acknowledge so Nango doesn't retry.
    return NextResponse.json({ received: true });
  }

  // Read the raw body ONCE and verify the signature against those exact bytes.
  const raw = await req.text();
  const signature = req.headers.get("X-Nango-Hmac-Sha256");
  if (!verifyNangoWebhookSignature(raw, signature)) {
    return NextResponse.json({ error: "Invalid signature." }, { status: 401 });
  }

  let body: NangoAuthWebhook;
  try {
    body = JSON.parse(raw) as NangoAuthWebhook;
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  }

  // Only auth events touch credentials. Sync/action/forward events are noise
  // here; a creation event before finalize simply matches 0 rows (harmless).
  const connectionId =
    typeof body.connectionId === "string" ? body.connectionId.trim() : "";
  if (body.type !== "auth" || !connectionId) {
    return NextResponse.json({ received: true, acted: false });
  }

  // A failed auth event is the ONLY refresh signal Nango sends — successful
  // refreshes are silent — so it is also the only warning that a customer's
  // grant died. Record it on the row so the integrations UI can prompt for a
  // reconnect instead of the channel going quiet with no explanation.
  if (body.success === false) {
    try {
      const flagged = await markNangoConnectionAuthFailed(connectionId, {
        operation: typeof body.operation === "string" ? body.operation : null,
        type: body.error?.type ?? null,
        description: body.error?.description ?? null,
      });
      console.warn(
        `[Nango] auth ${body.operation ?? "event"} failed for connection ${connectionId} ` +
          `(${body.error?.type ?? "unknown"}) — flagged ${flagged.matched} connection(s)`,
      );
      return NextResponse.json({ received: true, acted: true, ...flagged });
    } catch {
      return NextResponse.json({ error: "Processing failed." }, { status: 500 });
    }
  }

  try {
    const result = await remirrorNangoConnection(connectionId);
    return NextResponse.json({ received: true, ...result });
  } catch {
    // Let Nango redeliver — re-mirroring is idempotent (it overwrites the same
    // Vault secret), so a retry can only complete the work, not corrupt it.
    return NextResponse.json({ error: "Processing failed." }, { status: 500 });
  }
}
