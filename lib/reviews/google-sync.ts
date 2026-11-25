import "server-only";

import { and, eq, sql } from "drizzle-orm";

import { getDb } from "@/lib/db";
import {
  reviews,
  reviewSources,
  type NewReviewRow,
  type ReviewRow,
} from "@/lib/db/schema";

import {
  dispatchNewReviewEvents,
  existingReviewExternalIds,
} from "./webhook-events";
import {
  isGoogleReviewsConfigured,
  listGoogleReviews,
  replyToGoogleReview,
  type GoogleReview,
} from "./google";
import {
  getNangoConnectionToken,
  googleReviewsProviderConfigKey,
} from "./nango";

export type SyncResult =
  | { success: true; synced: number }
  | { error: string };

/** Sync no more often than this unless forced (manual "Sync now"). */
export const SYNC_STALE_AFTER_MS = 15 * 60 * 1000;

type GoogleSourceConfig = {
  nangoConnectionId?: string;
  nangoProviderConfigKey?: string;
};

type GoogleSourceRow = {
  id: string;
  teamId: string;
  externalAccountRef: string | null;
  lastSyncedAt: Date | null;
  config: GoogleSourceConfig | null;
};

async function getGoogleSource(
  teamId: string,
): Promise<GoogleSourceRow | null> {
  const db = getDb();
  const [row] = await db
    .select({
      id: reviewSources.id,
      teamId: reviewSources.teamId,
      externalAccountRef: reviewSources.externalAccountRef,
      lastSyncedAt: reviewSources.lastSyncedAt,
      config: reviewSources.config,
    })
    .from(reviewSources)
    .where(
      and(
        eq(reviewSources.teamId, teamId),
        eq(reviewSources.source, "GOOGLE"),
        eq(reviewSources.isConnected, true),
      ),
    )
    .limit(1);
  if (!row) return null;
  return { ...row, config: (row.config as GoogleSourceConfig | null) ?? null };
}

/** Fetch a fresh Google access token from Nango for the team's connection. */
async function getAccessToken(source: GoogleSourceRow): Promise<string> {
  const connectionId = source.config?.nangoConnectionId;
  if (!connectionId) {
    throw new Error(
      "Google connection is not linked to Nango — reconnect Google reviews.",
    );
  }
  const providerConfigKey =
    source.config?.nangoProviderConfigKey ?? googleReviewsProviderConfigKey();
  const token = await getNangoConnectionToken(providerConfigKey, connectionId);
  if (!token) {
    throw new Error(
      "Could not get a Google access token from Nango — reconnect Google reviews.",
    );
  }
  return token.accessToken;
}

/**
 * Upsert one page of Google reviews into the `reviews` table, keyed on
 * (team_id, source, external_id). Google wins for review content and for a
 * reply that is live on Google; a local reply is kept when Google has none
 * (e.g. our push is still pending or failed).
 */
async function upsertGoogleReviews(
  teamId: string,
  batch: GoogleReview[],
): Promise<void> {
  if (batch.length === 0) return;
  const db = getDb();

  const rows: NewReviewRow[] = batch.map((r) => ({
    teamId,
    source: "GOOGLE" as const,
    externalId: r.reviewId,
    authorName: r.authorName,
    rating: r.rating,
    body: r.body,
    reviewedAt: r.reviewedAt,
    isReplied: Boolean(r.reply),
    replyText: r.reply?.comment ?? null,
    repliedAt: r.reply?.updatedAt ?? null,
    replyStatus: r.reply ? ("POSTED" as const) : ("NONE" as const),
    replySource: r.reply ? "human" : null,
    metadata: { googleName: r.name },
  }));

  // Snapshot BEFORE the upsert so genuinely-new reviews can fire webhooks.
  const preExisting = await existingReviewExternalIds(teamId, rows);

  await db
    .insert(reviews)
    .values(rows)
    .onConflictDoUpdate({
      target: [reviews.teamId, reviews.source, reviews.externalId],
      targetWhere: sql`external_id is not null`,
      set: {
        authorName: sql`excluded.author_name`,
        rating: sql`excluded.rating`,
        body: sql`excluded.body`,
        reviewedAt: sql`excluded.reviewed_at`,
        // Keep engine/ticket keys, refresh the Google resource name.
        metadata: sql`${reviews.metadata} || excluded.metadata`,
        // A reply live on Google is authoritative; otherwise keep local state.
        replyText: sql`coalesce(excluded.reply_text, ${reviews.replyText})`,
        repliedAt: sql`coalesce(excluded.replied_at, ${reviews.repliedAt})`,
        isReplied: sql`excluded.is_replied or ${reviews.isReplied}`,
        replyStatus: sql`case when excluded.reply_text is not null then 'POSTED' else ${reviews.replyStatus} end`,
        replySource: sql`case when excluded.reply_text is not null and ${reviews.replyText} is null then excluded.reply_source else ${reviews.replySource} end`,
        updatedAt: sql`now()`,
        isDeleted: sql`false`,
      },
    });

  dispatchNewReviewEvents(teamId, rows, preExisting);
}

/**
 * Pull all reviews for the team's connected Google location into the local
 * `reviews` table. The dashboard only ever reads the table — this is the sole
 * write path from Google.
 */
export async function syncGoogleReviewsForTeam(
  teamId: string,
  { force = false }: { force?: boolean } = {},
): Promise<SyncResult> {
  if (!isGoogleReviewsConfigured()) {
    return { error: "Google reviews integration is not configured." };
  }

  const source = await getGoogleSource(teamId);
  if (!source) return { error: "Google is not connected for this team." };
  if (!source.externalAccountRef) {
    return { error: "Choose a Google business location first." };
  }

  const lastSynced = source.lastSyncedAt?.getTime() ?? 0;
  if (!force && Date.now() - lastSynced < SYNC_STALE_AFTER_MS) {
    return { success: true, synced: 0 };
  }

  const db = getDb();
  // Stamp first so concurrent page loads don't start overlapping syncs.
  await db
    .update(reviewSources)
    .set({ lastSyncedAt: new Date(), updatedAt: new Date() })
    .where(eq(reviewSources.id, source.id));

  try {
    const accessToken = await getAccessToken(source);
    const googleReviews = await listGoogleReviews(
      accessToken,
      source.externalAccountRef,
    );
    for (let i = 0; i < googleReviews.length; i += 50) {
      await upsertGoogleReviews(teamId, googleReviews.slice(i, i + 50));
    }
    return { success: true, synced: googleReviews.length };
  } catch (err) {
    console.error(`[reviews] Google sync failed for team ${teamId}:`, err);
    return {
      error: err instanceof Error ? err.message : "Google sync failed.",
    };
  }
}

export type PushReplyResult =
  | { pushed: true }
  | {
      pushed: false;
      reason: string;
      /**
       * The platform can't take this reply via API (e.g. Yelp without partner
       * access) — callers should record the reply locally instead of failing.
       */
      fallbackLocal?: boolean;
    };

/**
 * Publish a reply on Google for a locally stored review. No-op (with reason)
 * for non-Google reviews, manually added rows without an external id, or when
 * Google isn't connected — callers decide whether that's an error.
 */
export async function pushReplyToGoogle(
  review: Pick<ReviewRow, "teamId" | "source" | "externalId" | "metadata">,
  replyText: string,
): Promise<PushReplyResult> {
  if (review.source !== "GOOGLE") {
    return { pushed: false, reason: "Not a Google review." };
  }
  if (!review.externalId) {
    return { pushed: false, reason: "Review has no Google review id." };
  }
  if (!isGoogleReviewsConfigured()) {
    return {
      pushed: false,
      reason: "Google reviews integration is not configured.",
    };
  }

  const source = await getGoogleSource(review.teamId);
  if (!source?.externalAccountRef) {
    return { pushed: false, reason: "Google is not connected for this team." };
  }

  const reviewName =
    (review.metadata as { googleName?: string } | null)?.googleName ??
    `${source.externalAccountRef}/reviews/${review.externalId}`;

  const accessToken = await getAccessToken(source);
  await replyToGoogleReview(accessToken, reviewName, replyText);
  return { pushed: true };
}
