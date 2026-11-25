import "server-only";

import type { NangoConnectionToken } from "./nango";

/**
 * YouTube (Data API v3), connected through Nango OAuth 2.0 (Google).
 *
 * The Nango integration keyed `youtube` (Nango's **YouTube** provider) must
 * request the scope https://www.googleapis.com/auth/youtube.force-ssl — read,
 * reply to and moderate comments — and ask for offline access so Google issues
 * a refresh token (Nango's provider does; without it the grant dies in an hour).
 *
 * One grant can own several channels (brand accounts), so — like Facebook Pages —
 * the picker lists every channel `mine=true` returns. The routing key is the
 * channel id (`UC…`). Google access tokens live 1 hour; Nango refreshes them on
 * read, and token-refresh.ts re-mirrors them into Vault on schedule.
 *
 * Connect flow only for now: YouTube has no DMs and no comment webhooks (new
 * comments need polling `commentThreads.list`), and the chat worker does not
 * poll yet, so there is no subscription step here and a connected channel does
 * not receive anything.
 */

export const YOUTUBE_API = "https://www.googleapis.com/youtube/v3";
const REQUEST_TIMEOUT_MS = 10_000;

export type YouTubeChannel = {
  /** channel_connections.external_id — the channel id (`UC…`). */
  externalId: string;
  name: string;
};

/** Vault credential shape for a YouTube row. */
export type YouTubeChannelCredentials = {
  accessToken: string;
  channelId: string;
};

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function str(v: unknown): string | null {
  return typeof v === "string" && v.trim() ? v.trim() : null;
}

/** Every channel the authorized Google identity owns or manages. */
export async function fetchYouTubeChannels(
  accessToken: string,
): Promise<YouTubeChannel[]> {
  const url = new URL(`${YOUTUBE_API}/channels`);
  url.searchParams.set("part", "snippet");
  url.searchParams.set("mine", "true");
  url.searchParams.set("maxResults", "50");
  const res = await fetch(url, {
    headers: { Authorization: `Bearer ${accessToken}` },
    cache: "no-store",
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
  if (!res.ok) {
    const detail = await res.text().catch(() => "");
    throw new Error(
      `YouTube channels.list failed (${res.status}): ${detail.slice(0, 300)}`,
    );
  }
  const json: unknown = await res.json();
  const items = isRecord(json) && Array.isArray(json.items) ? json.items : [];
  const channels: YouTubeChannel[] = [];
  for (const item of items) {
    if (!isRecord(item)) continue;
    const id = str(item.id);
    if (!id) continue;
    const snippet = isRecord(item.snippet) ? item.snippet : {};
    const customUrl = str(snippet.customUrl);
    channels.push({
      externalId: id,
      name: str(snippet.title) ?? customUrl ?? id,
    });
  }
  return channels;
}

/** The channels a completed YouTube login can connect (zero or more). */
export async function listYouTubeTargets(
  token: NangoConnectionToken,
): Promise<Array<{ externalId: string; name: string }>> {
  return fetchYouTubeChannels(token.accessToken);
}

/**
 * Credentials to mirror into Vault. Returns null when the grant no longer
 * covers that channel (a reconnect as a different Google account), so callers
 * surface a re-connect instead of keeping one business's row on another's token.
 */
export async function deriveYouTubeChannelCredentials(
  token: NangoConnectionToken,
  externalId: string,
): Promise<{
  externalId: string;
  credentials: YouTubeChannelCredentials;
} | null> {
  const channels = await fetchYouTubeChannels(token.accessToken);
  if (!channels.some((c) => c.externalId === externalId)) return null;
  return {
    externalId,
    credentials: { accessToken: token.accessToken, channelId: externalId },
  };
}
