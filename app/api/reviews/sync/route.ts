import { NextResponse, type NextRequest } from "next/server";
import { and, eq, inArray } from "drizzle-orm";

import { getDb, isDbConfigured } from "@/lib/db";
import { reviewSources } from "@/lib/db/schema";
import {
  LIVE_REVIEW_SOURCES,
  syncConnectedReviewSources,
} from "@/lib/reviews/sync";

export const maxDuration = 300;

/**
 * Scheduled review sync for every team with a connected live source (Google,
 * Trustpilot). Protect with `Authorization: Bearer <CRON_SECRET>` and point a
 * scheduler at it (Vercel cron, pg_cron http, GitHub Actions — anything that
 * can GET).
 */
export async function GET(request: NextRequest) {
  const secret = process.env.CRON_SECRET?.trim();
  if (!secret) {
    return NextResponse.json(
      { error: "CRON_SECRET is not configured." },
      { status: 503 },
    );
  }
  if (request.headers.get("authorization") !== `Bearer ${secret}`) {
    return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  }
  if (!isDbConfigured()) {
    return NextResponse.json(
      { error: "Database is not configured." },
      { status: 503 },
    );
  }

  const db = getDb();
  const connected = await db
    .selectDistinct({ teamId: reviewSources.teamId })
    .from(reviewSources)
    .where(
      and(
        inArray(reviewSources.source, [...LIVE_REVIEW_SOURCES]),
        eq(reviewSources.isConnected, true),
      ),
    );

  const results: Array<{ teamId: string; synced: number; errors?: string[] }> =
    [];
  for (const { teamId } of connected) {
    const summary = await syncConnectedReviewSources(teamId, { force: true });
    results.push({
      teamId,
      synced: summary.synced,
      ...(summary.errors.length > 0 ? { errors: summary.errors } : {}),
    });
  }

  return NextResponse.json({ teams: results.length, results });
}
