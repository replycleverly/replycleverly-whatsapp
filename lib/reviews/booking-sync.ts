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
import {
  dispatchNewReviewEvents,
  existingReviewExternalIds,
} from "./webhook-events";
import {
  SYNC_STALE_AFTER_MS,
  type PushReplyResult,
  type SyncResult,
} from "./google-sync";
import {
  bookingAuthHeader,
  listBookingReviews,
  parseBookingPropertyRef,
  replyToBookingReview,
  type BookingReview,
} from "./booking";

/**
 * Incremental syncs re-read this far back from the last sync so replies that
 * clear Booking.com moderation (~48h) and late review edits are picked up.
 */
const INCREMENTAL_LOOKBACK_MS = 30 * 24 * 60 * 60 * 1000;

type BookingSourceRow = {
  id: string;
  teamId: string;
  externalAccountRef: string | null;
  lastSyncedAt: Date | null;
};

async function getBookingSource(
  teamId: string,
): Promise<BookingSourceRow | null> {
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
        eq(reviewSources.source, "BOOKING"),
        eq(reviewSources.isConnected, true),
      ),
    )
    .limit(1);
  return row ?? null;
}

/** Machine account Basic auth header from Vault; null when incomplete. */
async function getAuth(teamId: string, sourceId: string): Promise<string | null> {
  const creds = await getReviewSourceCredentials(teamId, sourceId);
  if (!creds.username || !creds.password) return null;
  return bookingAuthHeader(creds.username, creds.password);
}

/**
 * Upsert one page of Booking.com reviews into the `reviews` table, keyed on
 * (team_id, source, external_id). Same merge rules as Google/Trustpilot: the
 * platform wins for review content and for a reply that is live there; a
 * local reply is kept when the platform has none (e.g. ours is still in
 * Booking.com moderation).
 */
async function upsertBookingReviews(
  teamId: string,
  batch: BookingReview[],
): Promise<void> {
  if (batch.length === 0) return;
  const db = getDb();

  const rows: NewReviewRow[] = batch.map((r) => ({
    teamId,
    source: "BOOKING" as const,
    externalId: r.reviewId,
    authorName: r.authorName,
    rating: r.rating,
    title: r.title,
    body: r.body,
    reviewedAt: r.reviewedAt,
    isReplied: Boolean(r.reply),
    replyText: r.reply?.comment ?? null,
    repliedAt: r.reply?.updatedAt ?? null,
    replyStatus: r.reply ? ("POSTED" as const) : ("NONE" as const),
    replySource: r.reply ? "human" : null,
    metadata: r.score === null ? {} : { bookingScore: r.score },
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
        title: sql`excluded.title`,
        body: sql`excluded.body`,
        reviewedAt: sql`excluded.reviewed_at`,
        metadata: sql`${reviews.metadata} || excluded.metadata`,
        // A reply live on Booking.com is authoritative; otherwise keep local state.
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

function toFromDate(since: Date): string {
  return since.toISOString().slice(0, 10);
}

/**
 * Pull reviews for the team's connected Booking.com property into the local
 * `reviews` table. First sync fetches the full history; later syncs pass
 * from_date (last sync minus a lookback window) so routine refreshes stay
 * small and cheap against the machine account's rate limit. Mirrors
 * syncTrustpilotReviewsForTeam: this is the sole write path from Booking.com.
 */
export async function syncBookingReviewsForTeam(
  teamId: string,
  { force = false }: { force?: boolean } = {},
): Promise<SyncResult> {
  const source = await getBookingSource(teamId);
  if (!source) return { error: "Booking.com is not connected for this team." };

  const lastSynced = source.lastSyncedAt?.getTime() ?? 0;
  if (!force && Date.now() - lastSynced < SYNC_STALE_AFTER_MS) {
    return { success: true, synced: 0 };
  }

  const propertyId = parseBookingPropertyRef(source.externalAccountRef ?? "");
  if (!propertyId) {
    return {
      error:
        "Could not read the Booking.com property ID — enter the numeric property (hotel) ID on the connection.",
    };
  }

  const auth = await getAuth(teamId, source.id);
  if (!auth) {
    return {
      error:
        "Add your Booking.com machine account username and password to the connection to start syncing.",
    };
  }

  const db = getDb();
  // Stamp first so concurrent page loads don't start overlapping syncs.
  await db
    .update(reviewSources)
    .set({ lastSyncedAt: new Date(), updatedAt: new Date() })
    .where(eq(reviewSources.id, source.id));

  try {
    const fromDate = lastSynced
      ? toFromDate(new Date(lastSynced - INCREMENTAL_LOOKBACK_MS))
      : undefined;
    const bookingReviews = await listBookingReviews(auth, propertyId, {
      fromDate,
    });
    for (let i = 0; i < bookingReviews.length; i += 50) {
      await upsertBookingReviews(teamId, bookingReviews.slice(i, i + 50));
    }
    return { success: true, synced: bookingReviews.length };
  } catch (err) {
    console.error(`[reviews] Booking.com sync failed for team ${teamId}:`, err);
    return {
      error: err instanceof Error ? err.message : "Booking.com sync failed.",
    };
  }
}

/**
 * Publish a reply on Booking.com for a locally stored review. No-op (with
 * reason) for non-Booking reviews, rows without an external id, or when
 * Booking.com isn't connected — callers decide whether that's an error.
 * Booking.com moderates replies (~48h) and rejects replies to reviews that
 * have a score but no written comments.
 */
export async function pushReplyToBooking(
  review: Pick<ReviewRow, "teamId" | "source" | "externalId">,
  replyText: string,
): Promise<PushReplyResult> {
  if (review.source !== "BOOKING") {
    return { pushed: false, reason: "Not a Booking.com review." };
  }
  if (!review.externalId) {
    return { pushed: false, reason: "Review has no Booking.com review id." };
  }

  const source = await getBookingSource(review.teamId);
  if (!source) {
    return {
      pushed: false,
      reason: "Booking.com is not connected for this team.",
    };
  }

  const propertyId = parseBookingPropertyRef(source.externalAccountRef ?? "");
  if (!propertyId) {
    return {
      pushed: false,
      reason:
        "Could not read the Booking.com property ID — check the connection.",
    };
  }

  const auth = await getAuth(review.teamId, source.id);
  if (!auth) {
    return {
      pushed: false,
      reason:
        "Add your Booking.com machine account username and password to the connection to post replies.",
    };
  }

  await replyToBookingReview(auth, propertyId, review.externalId, replyText);
  return { pushed: true };
}
