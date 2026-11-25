import "server-only";

import { and, asc, eq, gt, inArray, isNotNull } from "drizzle-orm";

import { getDb } from "@/lib/db";
import { channelConnections } from "@/lib/db/schema";

import { remirrorNangoConnection } from "./nango-mirror";

/**
 * Scheduled re-mirror of short-lived Nango tokens into Vault.
 *
 * Nango refreshes a token whenever it is read, but emits NO webhook on a
 * successful refresh (lib/channels/README.md), so nothing pushes the new token
 * to the Vault copy the chat worker reads. That is harmless for Meta Page
 * tokens, which do not expire, but a TikTok access token lives 24 hours and
 * an X token 2 hours, a YouTube (Google) token 1 hour, an Instagram Login or Threads token 60 days: left alone, those channels would stop
 * replying once the mirrored copy lapsed.
 *
 * Driven by /api/cron/refresh-channel-tokens, run every few hours — well inside
 * the 24-hour lifetime, so one missed run never lets a token lapse. Re-mirroring
 * reads the connection through Nango (which refreshes it) and rewrites Vault.
 * A refresh that FAILS (revoked grant) is reported by Nango's auth webhook,
 * which flags the rows via markNangoConnectionAuthFailed — this job does not
 * duplicate that.
 */

/** Channels whose OAuth tokens expire too fast to rely on Nango's webhooks. */
export const SHORT_LIVED_TOKEN_CHANNELS = ["tiktok", "instagram", "threads", "twitter", "youtube"] as const;

/** Whether `value` names a channel the re-mirror job handles. */
export function isShortLivedTokenChannel(
  value: string,
): value is (typeof SHORT_LIVED_TOKEN_CHANNELS)[number] {
  return (SHORT_LIVED_TOKEN_CHANNELS as readonly string[]).includes(value);
}

export type TokenRefreshBatch = {
  /** Nango connections re-mirrored in this batch. */
  connections: number;
  /** channel_connections rows whose Vault token was rewritten. */
  updated: number;
  /** Connections that matched rows but rewrote none (gone / inaccessible). */
  failed: number;
  /** Last Nango connection id handled; pass back as `cursor` to continue. */
  nextCursor: string | null;
  done: boolean;
};

/**
 * Re-mirror up to `limit` Nango connections that back a short-lived-token
 * channel, paginated by nango_connection_id (one connection can back several
 * rows; remirrorNangoConnection rewrites all of them).
 */
export async function refreshShortLivedChannelTokens(opts: {
  limit: number;
  cursor?: string;
  /** Narrow the run to these channels (default: all short-lived ones). */
  channels?: readonly string[];
}): Promise<TokenRefreshBatch> {
  const db = getDb();
  const rows = await db
    .selectDistinct({ nangoConnectionId: channelConnections.nangoConnectionId })
    .from(channelConnections)
    .where(
      and(
        eq(channelConnections.authProvider, "nango"),
        inArray(
          channelConnections.channel,
          opts.channels?.length ? [...opts.channels] : [...SHORT_LIVED_TOKEN_CHANNELS],
        ),
        isNotNull(channelConnections.nangoConnectionId),
        opts.cursor
          ? gt(channelConnections.nangoConnectionId, opts.cursor)
          : undefined,
      ),
    )
    .orderBy(asc(channelConnections.nangoConnectionId))
    .limit(opts.limit);

  const batch: TokenRefreshBatch = {
    connections: 0,
    updated: 0,
    failed: 0,
    nextCursor: null,
    done: rows.length < opts.limit,
  };

  for (const { nangoConnectionId } of rows) {
    if (!nangoConnectionId) continue;
    batch.connections += 1;
    batch.nextCursor = nangoConnectionId;
    try {
      const result = await remirrorNangoConnection(nangoConnectionId);
      batch.updated += result.updated;
      if (result.matched > 0 && result.updated === 0) batch.failed += 1;
    } catch (error) {
      // One bad connection must not stall the rest of the batch.
      console.error(
        "[channels] token re-mirror failed",
        { nangoConnectionId },
        error,
      );
      batch.failed += 1;
    }
  }

  return batch;
}
