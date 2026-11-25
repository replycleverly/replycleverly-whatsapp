import "server-only";

import type { NangoConnectionToken } from "./nango";

/**
 * Threads ("Threads API"), connected through Nango OAuth.
 *
 * The Nango integration keyed `threads` uses the Meta app's Threads App ID /
 * secret (Meta app → Use cases → Access the Threads API) with the scopes
 * threads_basic, threads_manage_replies, threads_read_replies. One grant is one
 * Threads account, so — like Instagram Login — the picker has a single entry.
 *
 * The routing key is `/me`'s `id`, the Threads user id. Threads user tokens live
 * 60 days; Nango refreshes them, so token-refresh.ts re-mirrors them on schedule.
 *
 * Connect flow only for now: Threads has no DMs, and the chat worker does not
 * yet handle reply/mention webhooks, so there is no webhook subscription step
 * here and a connected account does not receive anything.
 */

export const THREADS_GRAPH = "https://graph.threads.net";
const DEFAULT_THREADS_VERSION = "v1.0";
const REQUEST_TIMEOUT_MS = 10_000;

export function threadsGraphVersion(): string {
  return process.env.THREADS_GRAPH_VERSION?.trim() || DEFAULT_THREADS_VERSION;
}

export type ThreadsAccount = {
  /** channel_connections.external_id — `/me` id. */
  externalId: string;
  name: string;
};

/** Vault credential shape for a Threads row. */
export type ThreadsChannelCredentials = {
  accessToken: string;
  apiHost: "threads";
  graphVersion: string;
};

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function str(v: unknown): string | null {
  if (typeof v === "number" && Number.isSafeInteger(v)) return String(v);
  return typeof v === "string" && v.trim() ? v.trim() : null;
}

/** The Threads account behind a user token, or null. */
export async function fetchThreadsAccount(
  accessToken: string,
): Promise<ThreadsAccount | null> {
  const url = new URL(`${THREADS_GRAPH}/${threadsGraphVersion()}/me`);
  url.searchParams.set("fields", "id,username,name");
  url.searchParams.set("access_token", accessToken);
  const res = await fetch(url, {
    cache: "no-store",
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
  if (!res.ok) {
    const detail = await res.text().catch(() => "");
    throw new Error(
      `Threads /me failed (${res.status}): ${detail.slice(0, 300)}`,
    );
  }
  const json: unknown = await res.json();
  if (!isRecord(json)) return null;
  const id = str(json.id);
  if (!id) return null;
  const username = str(json.username);
  return {
    externalId: id,
    name: username ? `@${username}` : (str(json.name) ?? id),
  };
}

/** The account a completed Threads login can connect (zero or one). */
export async function listThreadsTargets(
  token: NangoConnectionToken,
): Promise<Array<{ externalId: string; name: string }>> {
  const account = await fetchThreadsAccount(token.accessToken);
  return account ? [{ externalId: account.externalId, name: account.name }] : [];
}

/**
 * Credentials to mirror into Vault. Returns null when the grant no longer
 * belongs to that account (a reconnect as a different Threads user), so callers
 * surface a re-connect instead of keeping one business's row on another's token.
 */
export async function deriveThreadsChannelCredentials(
  token: NangoConnectionToken,
  externalId: string,
): Promise<{
  externalId: string;
  credentials: ThreadsChannelCredentials;
} | null> {
  const account = await fetchThreadsAccount(token.accessToken);
  if (!account || account.externalId !== externalId) return null;
  return {
    externalId,
    credentials: {
      accessToken: token.accessToken,
      apiHost: "threads",
      graphVersion: threadsGraphVersion(),
    },
  };
}
