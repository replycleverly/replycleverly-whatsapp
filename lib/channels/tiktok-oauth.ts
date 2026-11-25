import "server-only";

import type { NangoConnectionToken } from "./nango";

/**
 * TikTok (Business Messaging) token derivation for the Nango Auth-only flow.
 *
 * Nango's `tiktok-accounts` provider runs TikTok's business-account OAuth
 * (token: /open_api/v1.3/tt_user/oauth2/token/) and refreshes it. Unlike Meta,
 * one grant is exactly one account: the token response carries the authorized
 * account's `open_id`, which is both the routing key (inbound webhooks address
 * it as `user_openid`) and the `business_id` the send API takes. So the
 * "target picker" always has a single entry and nothing is derived from a
 * second token.
 *
 * Access tokens live 24 hours. Nango refreshes on read, but sends no webhook on
 * a successful refresh, so the mirrored Vault copy is kept current by
 * /api/cron/refresh-channel-tokens (lib/channels/token-refresh.ts).
 *
 * TODO(dev): the Business Messaging API is partner-gated. Confirm against the
 * approved app's docs — and a real connection — that `open_id` sits where
 * `readOpenId` looks and that `business/get/` returns the profile fields below.
 */

const TIKTOK_API = "https://business-api.tiktok.com/open_api/v1.3";

/** The single connectable account behind a TikTok grant. */
export type TikTokTarget = {
  /** channel_connections.external_id — the account's open_id. */
  externalId: string;
  /** Human label for the picker (@username / display name). */
  name: string;
};

/** Vault credential shape the worker's TikTok sender reads. */
export type TikTokChannelCredentials = {
  accessToken: string;
  businessId: string;
};

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function str(v: unknown): string | null {
  return typeof v === "string" && v.trim() ? v.trim() : null;
}

/**
 * The authorized account's open_id from Nango's raw token response. TikTok's
 * Business API wraps payloads in `{ code, message, data }`, so both the flat
 * and the wrapped shape are read.
 */
function readOpenId(raw: Record<string, unknown>): string | null {
  const data = isRecord(raw.data) ? raw.data : null;
  return str(raw.open_id) ?? str(data?.open_id);
}

/**
 * Best-effort profile label for the picker. Never fails the connect — the
 * open_id alone is enough to route — so any error falls back to null.
 */
async function fetchAccountLabel(
  accessToken: string,
  openId: string,
): Promise<string | null> {
  try {
    const url = new URL(`${TIKTOK_API}/business/get/`);
    url.searchParams.set("business_id", openId);
    url.searchParams.set("fields", JSON.stringify(["username", "display_name"]));
    const res = await fetch(url, {
      headers: { "Access-Token": accessToken },
      cache: "no-store",
    });
    if (!res.ok) return null;
    const json: unknown = await res.json();
    // HTTP 200 with a non-zero `code` is how this API reports errors.
    if (!isRecord(json) || json.code !== 0 || !isRecord(json.data)) return null;
    const username = str(json.data.username);
    return username ? `@${username}` : str(json.data.display_name);
  } catch {
    return null;
  }
}

/** The account a completed TikTok OAuth can connect (always zero or one). */
export async function listTikTokTargets(
  token: NangoConnectionToken,
): Promise<TikTokTarget[]> {
  const openId = readOpenId(token.raw);
  if (!openId) return [];
  const name = (await fetchAccountLabel(token.accessToken, openId)) ?? openId;
  return [{ externalId: openId, name }];
}

/**
 * Credentials to mirror into Vault for a connected account. Returns null when
 * the grant no longer belongs to that account (a reconnect as a different
 * TikTok user), so callers surface a re-connect instead of silently routing
 * one business's messages through another's token.
 */
export function deriveTikTokChannelCredentials(
  token: NangoConnectionToken,
  externalId: string,
): { externalId: string; credentials: TikTokChannelCredentials } | null {
  const openId = readOpenId(token.raw);
  if (!openId || openId !== externalId) return null;
  return {
    externalId: openId,
    credentials: { accessToken: token.accessToken, businessId: openId },
  };
}
