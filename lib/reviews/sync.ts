import "server-only";

import { and, eq, inArray } from "drizzle-orm";

import { getDb } from "@/lib/db";
import { reviewSources, type ReviewRow } from "@/lib/db/schema";

import {
  pushReplyToGoogle,
  syncGoogleReviewsForTeam,
  type PushReplyResult,
} from "./google-sync";
import {
  pushReplyToTrustpilot,
  syncTrustpilotReviewsForTeam,
} from "./trustpilot-sync";
import {
  pushReplyToBooking,
  syncBookingReviewsForTeam,
} from "./booking-sync";
import { pushReplyToYelp, syncYelpReviewsForTeam } from "./yelp-sync";
import {
  pushReplyToTripadvisor,
  syncTripadvisorReviewsForTeam,
} from "./tripadvisor-sync";

/**
 * Sources with a live ingestion integration. Other sources are connect-only:
 * reviews are added manually and replies stay local. Note Yelp is
 * ingestion-only for most teams — its reply push needs partner access and
 * otherwise falls back to a local reply (see PushReplyResult.fallbackLocal).
 */
export const LIVE_REVIEW_SOURCES = [
  "GOOGLE",
  "TRUSTPILOT",
  "BOOKING",
  "YELP",
  "TRIPADVISOR",
] as const;
export type LiveReviewSource = (typeof LIVE_REVIEW_SOURCES)[number];

export function isLiveReviewSource(
  source: string,
): source is LiveReviewSource {
  return (LIVE_REVIEW_SOURCES as readonly string[]).includes(source);
}

const SOURCE_LABELS: Record<LiveReviewSource, string> = {
  GOOGLE: "Google",
  TRUSTPILOT: "Trustpilot",
  BOOKING: "Booking.com",
  YELP: "Yelp",
  TRIPADVISOR: "Tripadvisor",
};

const SYNCERS: Record<
  LiveReviewSource,
  (teamId: string, opts: { force?: boolean }) => ReturnType<typeof syncGoogleReviewsForTeam>
> = {
  GOOGLE: syncGoogleReviewsForTeam,
  TRUSTPILOT: syncTrustpilotReviewsForTeam,
  BOOKING: syncBookingReviewsForTeam,
  YELP: syncYelpReviewsForTeam,
  TRIPADVISOR: syncTripadvisorReviewsForTeam,
};

export type TeamSyncSummary = {
  /** Connected live sources found for the team. */
  connected: number;
  /** Reviews upserted across all sources that synced successfully. */
  synced: number;
  /** One "<Platform>: <reason>" entry per source that failed. */
  errors: string[];
};

/**
 * Sync every connected live review source for a team (Google, Trustpilot,
 * Booking.com).
 * Each source no-ops within its staleness window unless forced; a failure on
 * one source never blocks the others.
 */
export async function syncConnectedReviewSources(
  teamId: string,
  { force = false }: { force?: boolean } = {},
): Promise<TeamSyncSummary> {
  const db = getDb();
  const rows = await db
    .select({ source: reviewSources.source })
    .from(reviewSources)
    .where(
      and(
        eq(reviewSources.teamId, teamId),
        eq(reviewSources.isConnected, true),
        inArray(reviewSources.source, [...LIVE_REVIEW_SOURCES]),
      ),
    );

  const summary: TeamSyncSummary = {
    connected: rows.length,
    synced: 0,
    errors: [],
  };
  for (const { source } of rows) {
    const result = await SYNCERS[source as LiveReviewSource](teamId, { force });
    if ("error" in result) {
      summary.errors.push(
        `${SOURCE_LABELS[source as LiveReviewSource]}: ${result.error}`,
      );
    } else {
      summary.synced += result.synced;
    }
  }
  return summary;
}

/**
 * Publish a reply on the review's platform. Callers gate on
 * isLiveReviewSource + externalId; anything else is reported, not thrown.
 */
export async function pushReplyToProvider(
  review: Pick<ReviewRow, "teamId" | "source" | "externalId" | "metadata">,
  replyText: string,
): Promise<PushReplyResult> {
  if (review.source === "GOOGLE") {
    return pushReplyToGoogle(review, replyText);
  }
  if (review.source === "TRUSTPILOT") {
    return pushReplyToTrustpilot(review, replyText);
  }
  if (review.source === "BOOKING") {
    return pushReplyToBooking(review, replyText);
  }
  if (review.source === "YELP") {
    return pushReplyToYelp(review, replyText);
  }
  if (review.source === "TRIPADVISOR") {
    return pushReplyToTripadvisor(review);
  }
  return {
    pushed: false,
    reason: "Live replies are not supported for this review platform.",
  };
}
