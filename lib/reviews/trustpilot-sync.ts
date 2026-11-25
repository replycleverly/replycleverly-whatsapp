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
  findTrustpilotBusinessUnitId,
  getTrustpilotAccessToken,
  listTrustpilotReviews,
  parseTrustpilotRef,
  replyToTrustpilotReview,
  type TrustpilotReview,
} from "./trustpilot";

type TrustpilotSourceRow = {
  id: string;
  teamId: string;
  externalAccountRef: string | null;
  config: unknown;
  lastSyncedAt: Date | null;
};

async function getTrustpilotSource(
  teamId: string,
): Promise<TrustpilotSourceRow | null> {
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
        eq(reviewSources.source, "TRUSTPILOT"),
        eq(reviewSources.isConnected, true),
      ),
    )
    .limit(1);
  return row ?? null;
}

type TrustpilotCredentials = {
  apiKey: string;
  apiSecret: string;
  /** Trustpilot business user id — required by the reply endpoint. */
  businessUserId: string | null;
};

/** Read the API key/secret from Vault; null when either is missing. */
async function getCredentials(
  teamId: string,
  sourceId: string,
): Promise<TrustpilotCredentials | null> {
  const creds = await getReviewSourceCredentials(teamId, sourceId);
  if (!creds.apiKey || !creds.apiSecret) return null;
  return {
    apiKey: creds.apiKey,
    apiSecret: creds.apiSecret,
    businessUserId: creds.businessUserId ?? null,
  };
}

/**
 * The business unit id for a source: the cached config value (only while the
 * entered ref it was resolved from is unchanged), the entered ref when it
 * already is a unit id, or a lookup by domain — cached back onto the row's
 * config so it resolves once per ref.
 */
async function resolveBusinessUnitId(
  source: TrustpilotSourceRow,
  apiKey: string,
): Promise<string | null> {
  const ref = source.externalAccountRef ?? "";
  const config = source.config as {
    businessUnitId?: string;
    businessUnitRef?: string;
  } | null;
  if (config?.businessUnitId && config.businessUnitRef === ref) {
    return config.businessUnitId;
  }

  const parsed = parseTrustpilotRef(ref);
  if (!parsed) return null;

  const unitId =
    "unitId" in parsed
      ? parsed.unitId
      : await findTrustpilotBusinessUnitId(apiKey, parsed.domain);
  if (!unitId) return null;

  const db = getDb();
  await db
    .update(reviewSources)
    .set({
      config: sql`coalesce(${reviewSources.config}, '{}'::jsonb) || ${JSON.stringify({ businessUnitId: unitId, businessUnitRef: ref })}::jsonb`,
      updatedAt: new Date(),
    })
    .where(eq(reviewSources.id, source.id));
  return unitId;
}

/**
 * Upsert one page of Trustpilot reviews into the `reviews` table, keyed on
 * (team_id, source, external_id). Same merge rules as Google: the platform
 * wins for review content and for a reply that is live there; a local reply
 * is kept when the platform has none (e.g. our push is still pending).
 */
async function upsertTrustpilotReviews(
  teamId: string,
  batch: TrustpilotReview[],
): Promise<void> {
  if (batch.length === 0) return;
  const db = getDb();

  const rows: NewReviewRow[] = batch.map((r) => ({
    teamId,
    source: "TRUSTPILOT" as const,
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
        body: sql`excluded.body`,
        reviewedAt: sql`excluded.reviewed_at`,
        metadata: sql`${reviews.metadata} || excluded.metadata`,
        // A reply live on Trustpilot is authoritative; otherwise keep local state.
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
 * Pull all reviews for the team's connected Trustpilot business unit into the
 * local `reviews` table. Mirrors syncGoogleReviewsForTeam: the dashboard only
 * ever reads the table — this is the sole write path from Trustpilot.
 */
export async function syncTrustpilotReviewsForTeam(
  teamId: string,
  { force = false }: { force?: boolean } = {},
): Promise<SyncResult> {
  const source = await getTrustpilotSource(teamId);
  if (!source) return { error: "Trustpilot is not connected for this team." };

  const lastSynced = source.lastSyncedAt?.getTime() ?? 0;
  if (!force && Date.now() - lastSynced < SYNC_STALE_AFTER_MS) {
    return { success: true, synced: 0 };
  }

  const credentials = await getCredentials(teamId, source.id);
  if (!credentials) {
    return {
      error:
        "Add your Trustpilot API key and secret to the connection to start syncing.",
    };
  }

  const db = getDb();
  // Stamp first so concurrent page loads don't start overlapping syncs.
  await db
    .update(reviewSources)
    .set({ lastSyncedAt: new Date(), updatedAt: new Date() })
    .where(eq(reviewSources.id, source.id));

  try {
    const businessUnitId = await resolveBusinessUnitId(
      source,
      credentials.apiKey,
    );
    if (!businessUnitId) {
      return {
        error:
          "Could not find the Trustpilot business — check the business URL or ID on the connection.",
      };
    }

    const accessToken = await getTrustpilotAccessToken(
      credentials.apiKey,
      credentials.apiSecret,
    );
    const trustpilotReviews = await listTrustpilotReviews(
      accessToken,
      businessUnitId,
    );
    for (let i = 0; i < trustpilotReviews.length; i += 50) {
      await upsertTrustpilotReviews(teamId, trustpilotReviews.slice(i, i + 50));
    }
    return { success: true, synced: trustpilotReviews.length };
  } catch (err) {
    console.error(`[reviews] Trustpilot sync failed for team ${teamId}:`, err);
    return {
      error: err instanceof Error ? err.message : "Trustpilot sync failed.",
    };
  }
}

/**
 * Publish a reply on Trustpilot for a locally stored review. No-op (with
 * reason) for non-Trustpilot reviews, manually added rows without an external
 * id, or when Trustpilot isn't connected — callers decide whether that's an
 * error.
 */
export async function pushReplyToTrustpilot(
  review: Pick<ReviewRow, "teamId" | "source" | "externalId">,
  replyText: string,
): Promise<PushReplyResult> {
  if (review.source !== "TRUSTPILOT") {
    return { pushed: false, reason: "Not a Trustpilot review." };
  }
  if (!review.externalId) {
    return { pushed: false, reason: "Review has no Trustpilot review id." };
  }

  const source = await getTrustpilotSource(review.teamId);
  if (!source) {
    return {
      pushed: false,
      reason: "Trustpilot is not connected for this team.",
    };
  }

  const credentials = await getCredentials(review.teamId, source.id);
  if (!credentials) {
    return {
      pushed: false,
      reason:
        "Add your Trustpilot API key and secret to the connection to post replies.",
    };
  }

  const accessToken = await getTrustpilotAccessToken(
    credentials.apiKey,
    credentials.apiSecret,
  );
  await replyToTrustpilotReview(
    accessToken,
    review.externalId,
    replyText,
    credentials.businessUserId ?? undefined,
  );
  return { pushed: true };
}
