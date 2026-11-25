import "server-only";

import { and, eq, inArray } from "drizzle-orm";

import { getDb } from "@/lib/db";
import { reviews, type NewReviewRow } from "@/lib/db/schema";
import { dispatchWebhookEventByTeam } from "@/lib/integrations/dispatch";

/**
 * review.received webhook support for the platform sync jobs (Google, Yelp,
 * Trustpilot, Booking, TripAdvisor). The syncs upsert whole batches, so "is
 * this review new?" is answered by snapshotting the existing external ids
 * BEFORE the upsert and dispatching only for ids that weren't there.
 */

/** External ids already stored for this team+source — call BEFORE the upsert. */
export async function existingReviewExternalIds(
  teamId: string,
  rows: NewReviewRow[],
): Promise<Set<string>> {
  const source = rows[0]?.source;
  const externalIds = rows
    .map((r) => r.externalId)
    .filter((id): id is string => typeof id === "string" && id.length > 0);
  if (!source || externalIds.length === 0) return new Set();
  try {
    const found = await getDb()
      .select({ externalId: reviews.externalId })
      .from(reviews)
      .where(
        and(
          eq(reviews.teamId, teamId),
          eq(reviews.source, source),
          inArray(reviews.externalId, externalIds),
        ),
      );
    return new Set(
      found
        .map((r) => r.externalId)
        .filter((id): id is string => id !== null),
    );
  } catch {
    // On failure err on the quiet side: treat everything as pre-existing so a
    // snapshot hiccup can't blast duplicate review.received events.
    return new Set(externalIds);
  }
}

/** Fire review.received for rows not in the pre-upsert snapshot — call AFTER. */
export function dispatchNewReviewEvents(
  teamId: string,
  rows: NewReviewRow[],
  preExisting: Set<string>,
): void {
  const fresh = rows.filter(
    (row): row is NewReviewRow & { externalId: string } =>
      typeof row.externalId === "string" &&
      row.externalId.length > 0 &&
      !preExisting.has(row.externalId),
  );
  const source = fresh[0]?.source;
  if (!source) return;

  // Fire-and-forget: a webhook hiccup must never fail the sync run.
  void (async () => {
    try {
      // Resolve the internal ids the upsert assigned, so the payload matches
      // the /api/v1/reviews shape (reviewId + externalId).
      const saved = await getDb()
        .select({ id: reviews.id, externalId: reviews.externalId })
        .from(reviews)
        .where(
          and(
            eq(reviews.teamId, teamId),
            eq(reviews.source, source),
            inArray(
              reviews.externalId,
              fresh.map((row) => row.externalId),
            ),
          ),
        );
      const idByExternalId = new Map(
        saved
          .filter((r): r is { id: string; externalId: string } => r.externalId !== null)
          .map((r) => [r.externalId, r.id]),
      );

      for (const row of fresh) {
        void dispatchWebhookEventByTeam(teamId, "review.received", {
          reviewId: idByExternalId.get(row.externalId) ?? null,
          externalId: row.externalId,
          source: row.source,
          rating: row.rating ?? null,
          authorName: row.authorName ?? null,
          title: row.title ?? null,
          body: row.body ?? null,
          reviewUrl: row.reviewUrl ?? null,
          reviewedAt: row.reviewedAt ?? null,
        });
      }
    } catch (error) {
      console.error("[webhooks] review.received dispatch failed", error);
    }
  })();
}
