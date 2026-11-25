import "server-only";

import { and, avg, count, desc, eq } from "drizzle-orm";

import { getDb } from "@/lib/db";
import {
  reviews,
  reviewSources,
  type ReviewRow,
  type ReviewSourceRow,
} from "@/lib/db/schema";

export type ReviewSourceFilter =
  | "ALL"
  | "GOOGLE"
  | "YELP"
  | "TRIPADVISOR"
  | "TRUSTPILOT"
  | "BOOKING"
  | "AIRBNB"
  | "FACEBOOK"
  | "CUSTOM"
  | "OTHER";

const REVIEWS_LIMIT = 200;

export async function getReviewsForTeam(
  teamId: string,
  source: ReviewSourceFilter = "ALL",
): Promise<ReviewRow[]> {
  const db = getDb();
  const filters = [eq(reviews.teamId, teamId), eq(reviews.isDeleted, false)];
  if (source !== "ALL") filters.push(eq(reviews.source, source));
  return db
    .select()
    .from(reviews)
    .where(and(...filters))
    .orderBy(desc(reviews.reviewedAt))
    .limit(REVIEWS_LIMIT);
}

export async function getReviewSourcesForTeam(
  teamId: string,
): Promise<ReviewSourceRow[]> {
  const db = getDb();
  return db
    .select()
    .from(reviewSources)
    .where(eq(reviewSources.teamId, teamId));
}

/** Reviews whose AI-generated reply draft is awaiting human approval. */
export async function getReviewsAwaitingApproval(
  teamId: string,
): Promise<ReviewRow[]> {
  const db = getDb();
  return db
    .select()
    .from(reviews)
    .where(
      and(
        eq(reviews.teamId, teamId),
        eq(reviews.isDeleted, false),
        eq(reviews.replyStatus, "PENDING_APPROVAL"),
      ),
    )
    .orderBy(desc(reviews.reviewedAt))
    .limit(REVIEWS_LIMIT);
}

export type ReviewStats = {
  total: number;
  averageRating: number;
  unreplied: number;
  needsApproval: number;
};

export async function getReviewStats(teamId: string): Promise<ReviewStats> {
  const db = getDb();
  const base = and(eq(reviews.teamId, teamId), eq(reviews.isDeleted, false));
  const [totals, unrepliedRow, pendingRow] = await Promise.all([
    db
      .select({ total: count(), average: avg(reviews.rating) })
      .from(reviews)
      .where(base),
    db
      .select({ value: count() })
      .from(reviews)
      .where(and(base, eq(reviews.isReplied, false))),
    db
      .select({ value: count() })
      .from(reviews)
      .where(and(base, eq(reviews.replyStatus, "PENDING_APPROVAL"))),
  ]);
  return {
    total: totals[0]?.total ?? 0,
    averageRating: Number(totals[0]?.average ?? 0),
    unreplied: unrepliedRow[0]?.value ?? 0,
    needsApproval: pendingRow[0]?.value ?? 0,
  };
}
