import "server-only";

import type { NangoConnectionToken } from "./nango";

/**
 * Twitter / X, connected through Nango OAuth 2.0 (user context, PKCE).
 *
 * The Nango integration keyed `twitter` must request the scopes users.read,
 * tweet.read, dm.read, dm.write and offline.access (without offline.access the
 * token cannot be refreshed). One grant is one X account, so — like Threads —
 * the picker has a single entry.
 *
 * The routing key is `/2/users/me`'s `id`, the numeric X account id; it is the
 * `for_user_id` the Account Activity webhook delivers DMs under. X access tokens
 * live about 2 hours; Nango refreshes them, so token-refresh.ts re-mirrors them.
 *
 * Only the connect flow lives here. Registering the Account Activity webhook
 * for the account is a platform-level step on X's side, not a per-account call.
 */

const X_API = "https://api.x.com/2";
const REQUEST_TIMEOUT_MS = 10_000;

export type TwitterAccount = {
  /** channel_connections.external_id — the numeric X user id. */
  externalId: string;
  name: string;
};

/** Vault credential shape for a Twitter row (what the chat worker reads). */
export type TwitterChannelCredentials = {
  accessToken: string;
};

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function str(v: unknown): string | null {
  return typeof v === "string" && v.trim() ? v.trim() : null;
}

/** The X account behind a user token, or null. */
export async function fetchTwitterAccount(
  accessToken: string,
): Promise<TwitterAccount | null> {
  const res = await fetch(`${X_API}/users/me?user.fields=username,name`, {
    headers: { Authorization: `Bearer ${accessToken}` },
    cache: "no-store",
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
  if (!res.ok) {
    const detail = await res.text().catch(() => "");
    throw new Error(
      `X /users/me failed (${res.status}): ${detail.slice(0, 300)}`,
    );
  }
  const json: unknown = await res.json();
  const data = isRecord(json) && isRecord(json.data) ? json.data : null;
  const id = data ? str(data.id) : null;
  if (!data || !id) return null;
  const username = str(data.username);
  return {
    externalId: id,
    name: username ? `@${username}` : (str(data.name) ?? id),
  };
}

/** The account a completed X login can connect (zero or one). */
export async function listTwitterTargets(
  token: NangoConnectionToken,
): Promise<Array<{ externalId: string; name: string }>> {
  const account = await fetchTwitterAccount(token.accessToken);
  return account ? [{ externalId: account.externalId, name: account.name }] : [];
}

/**
 * Credentials to mirror into Vault. Returns null when the grant no longer
 * belongs to that account (a reconnect as a different X user), so callers
 * surface a re-connect instead of keeping one business's row on another's token.
 */
export async function deriveTwitterChannelCredentials(
  token: NangoConnectionToken,
  externalId: string,
): Promise<{
  externalId: string;
  credentials: TwitterChannelCredentials;
} | null> {
  const account = await fetchTwitterAccount(token.accessToken);
  if (!account || account.externalId !== externalId) return null;
  return { externalId, credentials: { accessToken: token.accessToken } };
}
