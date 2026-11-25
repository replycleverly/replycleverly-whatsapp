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
  listTripadvisorReviews,
  parseTripadvisorLocationRef,
  type TripadvisorReview,
} from "./tripadvisor";

/**
 * Tripadvisor syncs no more often than this unless forced. Long window for
 * the same reason as Yelp: every call counts against the key's paid budget,
 * and the endpoint only ever returns the 5 most recent reviews — twice a day
 * is plenty to keep the local sliding-window history complete.
 */
export const TRIPADVISOR_SYNC_STALE_AFTER_MS = 12 * 60 * 60 * 1000;

/**
 * Hard per-team monthly API call ceiling, counted on the source row's config.
 * Keeps every team inside Tripadvisor's 5,000 free calls/month tier with wide
 * margin: the 12h cadence uses ~60 calls/month; 150 leaves room for manual
 * "Sync now" while capping the worst case at $1.50/month even past the free
 * tier. Applies to forced syncs too — cost caps are not bypassable.
 */
export const TRIPADVISOR_MONTHLY_CALL_BUDGET = 150;

type TripadvisorSourceRow = {
  id: string;
  teamId: string;
  externalAccountRef: string | null;
  config: unknown;
  lastSyncedAt: Date | null;
};

async function getTripadvisorSource(
  teamId: string,
): Promise<TripadvisorSourceRow | null> {
  const db = getDb();
  const [row] = await db
    .select({
      id: reviewSources.id,
      teamId: reviewSources.teamId,
      externalAccountRef: reviewSources.externalAccountRef,
      config: reviewSources.config,
      lastSyncedAt: reviewSources.lastSyncedAt,
    })
    .from(reviewSources)
    .where(
      and(
        eq(reviewSources.teamId, teamId),
        eq(reviewSources.source, "TRIPADVISOR"),
        eq(reviewSources.isConnected, true),
      ),
    )
    .limit(1);
  return row ?? null;
}

/** Calls already spent this calendar month (UTC), from the row's config. */
function budgetUsedThisMonth(config: unknown, month: string): number {
  const budget = (config as { apiBudget?: { month?: string; used?: number } })
    ?.apiBudget;
  if (!budget || budget.month !== month) return 0;
  return typeof budget.used === "number" && budget.used > 0 ? budget.used : 0;
}

/**
 * Upsert one sliding window of Tripadvisor reviews into the `reviews` table,
 * keyed on (team_id, source, external_id). The Content API never returns
 * owner responses, so — like Yelp — reply state is always local-only and is
 * never overwritten by the platform.
 */
async function upsertTripadvisorReviews(
  teamId: string,
  batch: TripadvisorReview[],
): Promise<void> {
  if (batch.length === 0) return;
  const db = getDb();

  const rows: NewReviewRow[] = batch.map((r) => ({
    teamId,
    source: "TRIPADVISOR" as const,
    externalId: r.reviewId,
    authorName: r.authorName,
    rating: r.rating,
    title: r.title,
    body: r.body,
    reviewUrl: r.url,
    reviewedAt: r.reviewedAt,
    metadata: {},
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
 * Pull the current 5-review window for the team's Tripadvisor location into
 * the local `reviews` table — exactly one billed Content API call per run,
 * throttled by TRIPADVISOR_SYNC_STALE_AFTER_MS and hard-capped by the
 * monthly call budget. Reviews accumulate locally as the window slides.
 */
export async function syncTripadvisorReviewsForTeam(
  teamId: string,
  { force = false }: { force?: boolean } = {},
): Promise<SyncResult> {
  const source = await getTripadvisorSource(teamId);
  if (!source) {
    return { error: "Tripadvisor is not connected for this team." };
  }

  const lastSynced = source.lastSyncedAt?.getTime() ?? 0;
  if (!force && Date.now() - lastSynced < TRIPADVISOR_SYNC_STALE_AFTER_MS) {
    return { success: true, synced: 0 };
  }

  // Cost cap first — it holds even for forced syncs.
  const month = new Date().toISOString().slice(0, 7);
  const used = budgetUsedThisMonth(source.config, month);
  if (used >= TRIPADVISOR_MONTHLY_CALL_BUDGET) {
    return {
      error:
        "Tripadvisor monthly API call budget reached for this team — syncing resumes next month.",
    };
  }

  const locationId = parseTripadvisorLocationRef(
    source.externalAccountRef ?? "",
  );
  if (!locationId) {
    return {
      error:
        "Could not read the Tripadvisor location — enter the numeric location ID or the listing URL on the connection.",
    };
  }

  const credentials = await getReviewSourceCredentials(teamId, source.id);
  if (!credentials.apiKey) {
    return {
      error:
        "Add your Tripadvisor Content API key to the connection to start syncing.",
    };
  }

  const db = getDb();
  // Stamp the sync time AND spend the budget slot before calling, so
  // concurrent page loads can neither overlap syncs nor double-spend.
  await db
    .update(reviewSources)
    .set({
      lastSyncedAt: new Date(),
      config: sql`coalesce(${reviewSources.config}, '{}'::jsonb) || ${JSON.stringify(
        { apiBudget: { month, used: used + 1 } },
      )}::jsonb`,
      updatedAt: new Date(),
    })
    .where(eq(reviewSources.id, source.id));

  try {
    const tripadvisorReviews = await listTripadvisorReviews(
      credentials.apiKey,
      locationId,
    );
    await upsertTripadvisorReviews(teamId, tripadvisorReviews);
    return { success: true, synced: tripadvisorReviews.length };
  } catch (err) {
    console.error(
      `[reviews] Tripadvisor sync failed for team ${teamId}:`,
      err,
    );
    return {
      error: err instanceof Error ? err.message : "Tripadvisor sync failed.",
    };
  }
}

/**
 * Tripadvisor has no public reply API — owner responses are posted in the
 * Tripadvisor Management Center. Replies always fall back to local so staff
 * can copy them over; never an error for a valid Tripadvisor review.
 */
export async function pushReplyToTripadvisor(
  review: Pick<ReviewRow, "teamId" | "source" | "externalId">,
): Promise<PushReplyResult> {
  if (review.source !== "TRIPADVISOR") {
    return { pushed: false, reason: "Not a Tripadvisor review." };
  }
  return {
    pushed: false,
    fallbackLocal: true,
    reason:
      "Tripadvisor has no reply API — the reply is saved here; post it in the Tripadvisor Management Center.",
  };
}
