import "server-only";

import { and, eq, sql } from "drizzle-orm";

import { getDb } from "@/lib/db";
import {
  reviews,
  reviewSources,
  type NewReviewRow,
  type ReviewRow,
} from "@/lib/db/schema";

import { getReviewSourceCredentials } from "./credentials";
import type { PushReplyResult, SyncResult } from "./google-sync";
import {
  dispatchNewReviewEvents,
  existingReviewExternalIds,
} from "./webhook-events";
import {
  listYelpReviews,
  parseYelpBusinessRef,
  replyToYelpReview,
  type YelpReview,
} from "./yelp";

/**
 * Yelp syncs no more often than this unless forced. Deliberately much longer
 * than the 15-minute window the free provider APIs use: every Fusion call is
 * billed (~$8–15 per 1,000) against a small daily quota, and the endpoint
 * only ever returns the latest 3–7 excerpts — twice a day is plenty.
 */
export const YELP_SYNC_STALE_AFTER_MS = 12 * 60 * 60 * 1000;

type YelpSourceRow = {
  id: string;
  teamId: string;
  externalAccountRef: string | null;
  lastSyncedAt: Date | null;
};

async function getYelpSource(teamId: string): Promise<YelpSourceRow | null> {
  const db = getDb();
  const [row] = await db
    .select({
      id: reviewSources.id,
      teamId: reviewSources.teamId,
      externalAccountRef: reviewSources.externalAccountRef,
      lastSyncedAt: reviewSources.lastSyncedAt,
    })
    .from(reviewSources)
    .where(
      and(
        eq(reviewSources.teamId, teamId),
        eq(reviewSources.source, "YELP"),
        eq(reviewSources.isConnected, true),
      ),
    )
    .limit(1);
  return row ?? null;
}

type YelpCredentials = {
  /** Fusion (Places) API key — required to read reviews. */
  apiKey: string;
  /** Partner R2R business-user token — optional, enables live replies. */
  businessUserToken: string | null;
};

async function getCredentials(
  teamId: string,
  sourceId: string,
): Promise<YelpCredentials | null> {
  const creds = await getReviewSourceCredentials(teamId, sourceId);
  if (!creds.apiKey) return null;
  return {
    apiKey: creds.apiKey,
    businessUserToken: creds.businessUserToken ?? null,
  };
}

/**
 * Upsert Yelp review excerpts into the `reviews` table, keyed on
 * (team_id, source, external_id). Fusion never returns our replies, so —
 * unlike Google/Trustpilot/Booking — reply state is always local-only and is
 * never overwritten by the platform.
 */
async function upsertYelpReviews(
  teamId: string,
  batch: YelpReview[],
): Promise<void> {
  if (batch.length === 0) return;
  const db = getDb();

  const rows: NewReviewRow[] = batch.map((r) => ({
    teamId,
    source: "YELP" as const,
    externalId: r.reviewId,
    authorName: r.authorName,
    rating: r.rating,
    body: r.body,
    reviewUrl: r.url,
    reviewedAt: r.reviewedAt,
    metadata: { excerptOnly: true },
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
        reviewUrl: sql`excluded.review_url`,
        reviewedAt: sql`excluded.reviewed_at`,
        metadata: sql`${reviews.metadata} || excluded.metadata`,
        updatedAt: sql`now()`,
        isDeleted: sql`false`,
      },
    });

  dispatchNewReviewEvents(teamId, rows, preExisting);
}

/**
 * Pull the latest review excerpts for the team's Yelp business into the local
 * `reviews` table — exactly one billed Fusion call per run, throttled by
 * YELP_SYNC_STALE_AFTER_MS to keep the recurring cost near-zero. Mirrors the
 * other providers: this is the sole write path from Yelp.
 */
export async function syncYelpReviewsForTeam(
  teamId: string,
  { force = false }: { force?: boolean } = {},
): Promise<SyncResult> {
  const source = await getYelpSource(teamId);
  if (!source) return { error: "Yelp is not connected for this team." };

  const lastSynced = source.lastSyncedAt?.getTime() ?? 0;
  if (!force && Date.now() - lastSynced < YELP_SYNC_STALE_AFTER_MS) {
    return { success: true, synced: 0 };
  }

  const businessRef = parseYelpBusinessRef(source.externalAccountRef ?? "");
  if (!businessRef) {
    return {
      error:
        "Could not read the Yelp business — enter the business ID, alias, or yelp.com/biz URL on the connection.",
    };
  }

  const credentials = await getCredentials(teamId, source.id);
  if (!credentials) {
    return {
      error: "Add your Yelp Fusion API key to the connection to start syncing.",
    };
  }

  const db = getDb();
  // Stamp first so concurrent page loads don't start overlapping syncs.
  await db
    .update(reviewSources)
    .set({ lastSyncedAt: new Date(), updatedAt: new Date() })
    .where(eq(reviewSources.id, source.id));

  try {
    const yelpReviews = await listYelpReviews(credentials.apiKey, businessRef);
    await upsertYelpReviews(teamId, yelpReviews);
    return { success: true, synced: yelpReviews.length };
  } catch (err) {
    console.error(`[reviews] Yelp sync failed for team ${teamId}:`, err);
    return {
      error: err instanceof Error ? err.message : "Yelp sync failed.",
    };
  }
}

/**
 * Publish a reply on Yelp via the partner R2R API when the team has a
 * business-user token. Without one the reply is NOT an error: it falls back
 * to local-only (`fallbackLocal`), since most Yelp businesses reply manually
 * in Yelp for Business. Yelp enforces 20 responses per location per day.
 */
export async function pushReplyToYelp(
  review: Pick<ReviewRow, "teamId" | "source" | "externalId">,
  replyText: string,
): Promise<PushReplyResult> {
  if (review.source !== "YELP") {
    return { pushed: false, reason: "Not a Yelp review." };
  }
  if (!review.externalId) {
    return { pushed: false, reason: "Review has no Yelp review id." };
  }

  const source = await getYelpSource(review.teamId);
  if (!source) {
    return { pushed: false, reason: "Yelp is not connected for this team." };
  }

  const credentials = await getCredentials(review.teamId, source.id);
  if (!credentials?.businessUserToken) {
    return {
      pushed: false,
      fallbackLocal: true,
      reason:
        "No Yelp partner access token on the connection — the reply is saved here; post it on Yelp for Business.",
    };
  }

  await replyToYelpReview(
    credentials.businessUserToken,
    review.externalId,
    replyText,
  );
  return { pushed: true };
}
