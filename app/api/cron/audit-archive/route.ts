import { NextResponse } from "next/server";
import { timingSafeEqual } from "node:crypto";

import { isDbConfigured } from "@/lib/db";
import { archiveAuditLogs } from "@/lib/audit/archive";

// Parquet encoding + S3 upload need the Node runtime (not edge).
export const runtime = "nodejs";
export const maxDuration = 300;

/**
 * Audit-log archival cron endpoint. Moves `audit_events` rows older than
 * `?days` (default 30) into Cloudflare R2 as Apache Parquet, partitioned by
 * team + day, then prunes them from Postgres. See lib/audit/archive.ts.
 *
 * Run ONCE PER DAY. Batched: pass `?limit=N` to cap rows per call; the
 * response's `done` flag is false while more remain, so a scheduler can loop
 * until it's true (see workers/audit-archive).
 *
 * Auth: `Authorization: Bearer $CRON_SECRET` (or `?secret=`), same as
 * /api/cron/billing. Refuses to run when CRON_SECRET is unset.
 */
async function handle(req: Request): Promise<Response> {
  const secret = process.env.CRON_SECRET?.trim();
  if (!secret) {
    return NextResponse.json(
      { error: "CRON_SECRET is not configured." },
      { status: 503 },
    );
  }

  const url = new URL(req.url);
  const provided =
    req.headers.get("authorization")?.replace(/^Bearer\s+/i, "").trim() ||
    url.searchParams.get("secret")?.trim() ||
    "";
  const a = Buffer.from(secret);
  const b = Buffer.from(provided);
  if (a.length !== b.length || !timingSafeEqual(a, b)) {
    return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  }

  if (!isDbConfigured()) {
    return NextResponse.json(
      { error: "Service unavailable." },
      { status: 503 },
    );
  }

  const rawDays = Number(url.searchParams.get("days"));
  const olderThanDays =
    Number.isFinite(rawDays) && rawDays > 0 ? Math.floor(rawDays) : 30;
  const rawLimit = Number(url.searchParams.get("limit"));
  const limit =
    Number.isFinite(rawLimit) && rawLimit > 0 ? Math.floor(rawLimit) : undefined;

  const startedAt = Date.now();
  try {
    const result = await archiveAuditLogs({ olderThanDays, limit });
    const status = result.ok ? 200 : 500;
    return NextResponse.json(
      { ...result, tookMs: Date.now() - startedAt, olderThanDays },
      { status },
    );
  } catch (error) {
    return NextResponse.json(
      {
        ok: false,
        error: error instanceof Error ? error.message : "archive failed",
      },
      { status: 500 },
    );
  }
}

export async function POST(req: Request): Promise<Response> {
  return await handle(req);
}

// Some schedulers (Vercel Cron included) only issue GETs.
export async function GET(req: Request): Promise<Response> {
  return await handle(req);
}
