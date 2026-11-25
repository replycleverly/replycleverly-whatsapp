import "server-only";

import type { NangoConnectionToken } from "./nango";

/**
 * Instagram through Instagram Login ("Instagram API with Instagram Login").
 *
 * Every Instagram professional account (Business or Creator) can connect this
 * way, with or without a Facebook Page — so this is THE Instagram path; only
 * Facebook Messenger still uses Facebook Login (meta-oauth.ts). Personal
 * accounts can't connect at all: Meta offers them no messaging API.
 *
 * The Nango integration keyed `instagram` uses Nango's Instagram provider with
 * the app's Instagram App ID / secret (Meta app → Instagram → API setup with
 * Instagram login) and the scopes instagram_business_basic,
 * instagram_business_manage_messages, instagram_business_manage_comments.
 * Webhooks for these accounts are signed with that Instagram app secret, which
 * platform-app-secrets.ts copies from the integration into Vault.
 *
 * One grant = one account. The routing key is `/me`'s `user_id` — the
 * professional account id webhooks address — NOT `id`, which is app-scoped.
 * The same account has a different id under Facebook Login, so a business that
 * connected the old way must reconnect.
 *
 * Instagram user tokens live 60 days; Nango refreshes them silently, so
 * token-refresh.ts re-mirrors them on schedule like TikTok's.
 */

export const INSTAGRAM_GRAPH = "https://graph.instagram.com";
const DEFAULT_INSTAGRAM_VERSION = "v25.0";
const REQUEST_TIMEOUT_MS = 10_000;

export function instagramGraphVersion(): string {
  return (
    process.env.INSTAGRAM_GRAPH_VERSION?.trim() || DEFAULT_INSTAGRAM_VERSION
  );
}

/**
 * Webhook fields an account is subscribed to on connect. `messages` for DMs
 * (incl. story replies and mentions), `comments` / `mentions` for posts.
 */
const INSTAGRAM_SUBSCRIBED_FIELDS = "messages,comments,mentions";

export type InstagramAccount = {
  /** channel_connections.external_id — `/me` user_id. */
  externalId: string;
  name: string;
  accountType: string | null;
};

/**
 * Vault credential shape the worker's Instagram sender reads.
 * `apiHost: "instagram"` tells it to call graph.instagram.com with the
 * Instagram user token (a Facebook-Login row instead carries a Page token for
 * graph.facebook.com).
 */
export type InstagramChannelCredentials = {
  accessToken: string;
  apiHost: "instagram";
  graphVersion: string;
};

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function str(v: unknown): string | null {
  if (typeof v === "number" && Number.isSafeInteger(v)) return String(v);
  return typeof v === "string" && v.trim() ? v.trim() : null;
}

/** The professional account behind an Instagram Login token, or null. */
export async function fetchInstagramAccount(
  accessToken: string,
): Promise<InstagramAccount | null> {
  const url = new URL(`${INSTAGRAM_GRAPH}/${instagramGraphVersion()}/me`);
  url.searchParams.set("fields", "user_id,username,name,account_type");
  url.searchParams.set("access_token", accessToken);
  const res = await fetch(url, {
    cache: "no-store",
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
  if (!res.ok) {
    const detail = await res.text().catch(() => "");
    throw new Error(
      `Instagram /me failed (${res.status}): ${detail.slice(0, 300)}`,
    );
  }
  const json: unknown = await res.json();
  if (!isRecord(json)) return null;
  const userId = str(json.user_id);
  if (!userId) return null;
  const username = str(json.username);
  return {
    externalId: userId,
    name: username ? `@${username}` : (str(json.name) ?? userId),
    accountType: str(json.account_type),
  };
}

/** The account a completed Instagram Login can connect (zero or one). */
export async function listInstagramTargets(
  token: NangoConnectionToken,
): Promise<Array<{ externalId: string; name: string }>> {
  const account = await fetchInstagramAccount(token.accessToken);
  return account ? [{ externalId: account.externalId, name: account.name }] : [];
}

/**
 * Credentials to mirror into Vault. Returns null when the grant no longer
 * belongs to that account (a reconnect as a different Instagram user), so
 * callers surface a re-connect instead of routing one business's messages
 * through another's token.
 */
export async function deriveInstagramChannelCredentials(
  token: NangoConnectionToken,
  externalId: string,
): Promise<{
  externalId: string;
  credentials: InstagramChannelCredentials;
} | null> {
  const account = await fetchInstagramAccount(token.accessToken);
  if (!account || account.externalId !== externalId) return null;
  return {
    externalId,
    credentials: {
      accessToken: token.accessToken,
      apiHost: "instagram",
      graphVersion: instagramGraphVersion(),
    },
  };
}

/**
 * Turn on webhook delivery for the account. OAuth alone starts none — without
 * this a connection looks healthy and receives nothing. Idempotent. Throws when
 * Meta refuses (usually a permission the business didn't grant).
 */
export async function subscribeInstagramAccount(
  accessToken: string,
): Promise<void> {
  const url = new URL(
    `${INSTAGRAM_GRAPH}/${instagramGraphVersion()}/me/subscribed_apps`,
  );
  url.searchParams.set("subscribed_fields", INSTAGRAM_SUBSCRIBED_FIELDS);
  url.searchParams.set("access_token", accessToken);
  const res = await fetch(url, {
    method: "POST",
    cache: "no-store",
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
  const detail = await res.text().catch(() => "");
  let success = false;
  try {
    const json: unknown = JSON.parse(detail);
    success = isRecord(json) && json.success === true;
  } catch {
    success = false;
  }
  if (!res.ok || !success) {
    throw new Error(
      `Instagram subscribed_apps failed (${res.status}): ${detail.slice(0, 300)}`,
    );
  }
}
