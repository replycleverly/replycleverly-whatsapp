import { NextResponse } from "next/server";
import { timingSafeEqual } from "node:crypto";

import { isDbConfigured } from "@/lib/db";
import { isCloudRunConfigured } from "@/lib/knowledge/cloud-run";
import { refreshReflinkBatch } from "@/lib/knowledge/reflink-refresh";

/**
 * Ref-link re-crawl cron endpoint.
 *
 * Re-runs the Cloud Run crawl/extract for every live knowledge URL
 * (doc_tag=REFLINK anchor rows: is_deleted = false AND is_active = true) so the
 * extracted knowledge tracks source-site changes. See
 * lib/knowledge/reflink-refresh.ts.
 *
 * Run it ONCE PER DAY. It's idempotent: Cloud Run upserts each anchor's child
 * chunks on (file_ref_id, chunk_index), so a re-crawl replaces them in place and
 * an unchanged site just rewrites the same content.
 *
 * Batching (for wall-clock/CPU-limited runtimes like Cloudflare Workers): pass
 * `?limit=N` to re-trigger at most N anchors per call. The response's
 * `nextCursor` (last anchor id) is passed back as `?cursor=` to continue; loop
 * until `done: true`. Batches paginate by anchor id.
 *
 * Auth: requires `Authorization: Bearer $CRON_SECRET` (or `?secret=` for
 * schedulers that can't set headers). Refuses to run when CRON_SECRET is unset
 * so it can never be publicly triggered.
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

  if (!isDbConfigured() || !isCloudRunConfigured()) {
    return NextResponse.json(
      { error: "Knowledge indexing is not configured." },
      { status: 503 },
    );
  }

  // ?limit=N (clamped to [1, 500]) + ?cursor=<anchor id>.
  const rawLimit = Number(url.searchParams.get("limit"));
  const limit =
    Number.isFinite(rawLimit) && rawLimit > 0
      ? Math.min(Math.floor(rawLimit), 500)
      : 50;
  const cursor = url.searchParams.get("cursor")?.trim() || undefined;

  const startedAt = Date.now();
  const batch = await refreshReflinkBatch({ limit, cursor });
  return NextResponse.json({
    ok: true,
    tookMs: Date.now() - startedAt,
    ...batch,
  });
}

export async function POST(req: Request): Promise<Response> {
  return await handle(req);
}

// Some schedulers only issue GETs.
export async function GET(req: Request): Promise<Response> {
  return await handle(req);
}
