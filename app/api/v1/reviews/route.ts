import { NextResponse } from "next/server";
import { after } from "next/server";

import { and, eq, sql, type SQL } from "drizzle-orm";
import { z } from "zod";

import { getDb, isDbConfigured } from "@/lib/db";
import { reviews, teams, type NewReviewRow } from "@/lib/db/schema";
import { authenticateApiKey } from "@/lib/integrations/api-auth";
import { dispatchWebhookEventByTeam } from "@/lib/integrations/dispatch";
import { isTrustedIngest } from "@/lib/integrations/ingest-auth";
import { generateReviewReply } from "@/lib/ai/review-engine";
import {
  ADMIN_SUSPENDED_STATUS,
  TEAM_SUSPENDED_BY_ADMIN_MESSAGE,
} from "@/lib/team/suspension-message";

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "Authorization, x-api-key, Content-Type",
};

function json(body: unknown, status = 200) {
  return NextResponse.json(body, { status, headers: CORS });
}

/**
 * Sources accepted from the public API. GOOGLE/TRUSTPILOT/BOOKING/YELP/
 * TRIPADVISOR have first-party sync integrations — pushing into them here is
 * allowed (e.g. a PMS bridge) but the sync's platform-wins merge may
 * overwrite pushed fields on the next run.
 */
const SOURCES = [
  "GOOGLE",
  "YELP",
  "TRIPADVISOR",
  "TRUSTPILOT",
  "FACEBOOK",
  "BOOKING",
  "AIRBNB",
  "CUSTOM",
  "OTHER",
] as const;

const inboundReviewSchema = z
  .object({
    /** Trusted ingest only. For API-key requests the team comes from the key;
     *  if given it must match the key's team. */
    teamId: z.string().uuid().optional(),
    source: z.enum(SOURCES).default("CUSTOM"),
    /** Provider-unique id — enables idempotent upserts on re-delivery. */
    externalId: z.string().min(1).max(500).optional(),
    authorName: z.string().max(200).optional(),
    rating: z.number().int().min(1).max(5).optional(),
    title: z.string().max(500).optional(),
    body: z.string().max(10_000).optional(),
    reviewUrl: z.string().url().max(1_000).optional(),
    reviewedAt: z.coerce.date().optional(),
    metadata: z.record(z.string(), z.unknown()).optional(),
    /**
     * Run the team's reviews config (AI draft / saved reply / approval
     * workflow) on the stored review. Uses reply credits.
     */
    generateReply: z.boolean().default(false),
  })
  .refine((v) => v.body?.trim() || v.rating !== undefined, {
    message: "Provide at least a body or a rating.",
  });

/**
 * Public API: push a review into the Review Inbox. This is the ingestion
 * endpoint behind the "Custom API Integration" card — used by the Airbnb
 * email-ingest worker, Zapier/Make automations, or a customer's own systems.
 *
 * Authenticate with `Authorization: Bearer rc_live_…` (Settings → Integrations
 * → API & Webhooks). Reviews with an externalId are upserted per
 * (team, source, externalId), so re-delivering the same notification is safe.
 */
export async function POST(request: Request) {
  const trusted = isTrustedIngest(request);
  const auth = trusted ? null : await authenticateApiKey(request);
  if (!trusted && !auth) {
    return json({ error: "Invalid or missing API key." }, 401);
  }
  if (!isDbConfigured()) {
    return json({ error: "Service unavailable." }, 503);
  }

  let parsed: z.infer<typeof inboundReviewSchema>;
  try {
    parsed = inboundReviewSchema.parse(await request.json());
  } catch (err) {
    const message =
      err instanceof z.ZodError
        ? err.issues.map((i) => i.message).join(" ")
        : "Invalid JSON body.";
    return json({ error: message }, 400);
  }

  const db = getDb();

  // Resolve the target team. An API key is scoped to a single team, so it can
  // only push to its own team; a mismatching teamId in the body is rejected.
  // The trusted ingest path has no key, so it must name the team explicitly.
  let teamWhere: SQL | undefined;
  if (auth) {
    if (parsed.teamId && parsed.teamId !== auth.teamId) {
      return json({ error: "This API key cannot post to that team." }, 403);
    }
    teamWhere = eq(teams.id, auth.teamId);
  } else {
    if (!parsed.teamId) {
      return json({ error: "teamId is required for ingest requests." }, 400);
    }
    teamWhere = eq(teams.id, parsed.teamId);
  }
  // `status` is the platform's lifecycle flag (the admin app suspends one
  // business with it); `is_active` is the tenant's own switch. Selected rather
  // than filtered on so a suspended business gets the reason instead of a bare
  // "unknown business".
  const [team] = await db
    .select({ id: teams.id, status: teams.status })
    .from(teams)
    .where(and(teamWhere, eq(teams.isActive, true), eq(teams.isDeleted, false)))
    .limit(1);
  if (!team) {
    return json(
      { error: parsed.teamId ? "Unknown teamId for this account." : "No active business found for this account." },
      404,
    );
  }
  if (team.status !== "ACTIVE") {
    return json(
      {
        error:
          team.status === ADMIN_SUSPENDED_STATUS
            ? TEAM_SUSPENDED_BY_ADMIN_MESSAGE
            : "This business is not available.",
      },
      403,
    );
  }

  const row: NewReviewRow = {
    teamId: team.id,
    source: parsed.source,
    externalId: parsed.externalId ?? null,
    authorName: parsed.authorName?.trim() || null,
    rating: parsed.rating ?? null,
    title: parsed.title?.trim() || null,
    body: parsed.body?.trim() || null,
    reviewUrl: parsed.reviewUrl ?? null,
    reviewedAt: parsed.reviewedAt ?? new Date(),
    metadata: { ...parsed.metadata, ingestedVia: trusted ? "email-worker" : "api" },
  };

  let reviewId: string | undefined;
  let created = true;
  if (parsed.externalId) {
    const [saved] = await db
      .insert(reviews)
      .values(row)
      .onConflictDoUpdate({
        target: [reviews.teamId, reviews.source, reviews.externalId],
        targetWhere: sql`external_id is not null`,
        set: {
          authorName: sql`coalesce(excluded.author_name, ${reviews.authorName})`,
          rating: sql`coalesce(excluded.rating, ${reviews.rating})`,
          title: sql`coalesce(excluded.title, ${reviews.title})`,
          body: sql`coalesce(excluded.body, ${reviews.body})`,
          reviewUrl: sql`coalesce(excluded.review_url, ${reviews.reviewUrl})`,
          reviewedAt: sql`coalesce(excluded.reviewed_at, ${reviews.reviewedAt})`,
          metadata: sql`${reviews.metadata} || excluded.metadata`,
          updatedAt: sql`now()`,
          isDeleted: sql`false`,
        },
      })
      .returning({ id: reviews.id, createdAt: reviews.createdAt, updatedAt: reviews.updatedAt });
    reviewId = saved?.id;
    created = !saved?.updatedAt || saved.updatedAt <= saved.createdAt;
  } else {
    const [saved] = await db
      .insert(reviews)
      .values(row)
      .returning({ id: reviews.id });
    reviewId = saved?.id;
  }

  if (!reviewId) {
    return json({ error: "Failed to store the review." }, 500);
  }

  // Re-delivered/updated reviews don't re-fire the webhook — new ones only.
  if (created) {
    void dispatchWebhookEventByTeam(row.teamId, "review.received", {
      reviewId,
      externalId: row.externalId ?? null,
      source: row.source,
      rating: row.rating,
      authorName: row.authorName,
      title: row.title,
      body: row.body,
      reviewUrl: row.reviewUrl,
      reviewedAt: row.reviewedAt,
    });
  }

  // Draft generation is slow (AI call) — run it after the response is sent.
  if (parsed.generateReply && row.body) {
    const id = reviewId;
    after(async () => {
      try {
        await generateReviewReply(id);
      } catch (err) {
        console.error("[api/v1/reviews] reply generation failed:", err);
      }
    });
  }

  return json(
    {
      id: reviewId,
      teamId: team.id,
      source: parsed.source,
      created,
      replyRequested: Boolean(parsed.generateReply && row.body),
    },
    created ? 201 : 200,
  );
}

export function OPTIONS() {
  return new NextResponse(null, { status: 204, headers: CORS });
}
