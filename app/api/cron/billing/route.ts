import { NextResponse } from "next/server";
import { randomUUID, timingSafeEqual } from "node:crypto";
import { isDbConfigured } from "@/lib/db";
import { hasSkipCash } from "@/lib/skipcash/config";
import { runDueBilling } from "@/lib/billing/skipcash-billing";

/**
 * Recurring-billing cron endpoint. Charges every ACTIVE subscription whose
 * `next_charge_at` has arrived via SkipCash MIT, applies scheduled downgrades
 * and period-end cancellations, and duns failures (daily retry → downgrade
 * after the org's grace attempts, default 5). See lib/billing/skipcash-billing.ts.
 *
 * Run it ONCE PER DAY (it's idempotent within a day: successes move
 * next_charge_at forward; failures wait for the next run, which is what
 * spaces dunning retries a day apart). Any scheduler works:
 *   - Cloudflare Worker Cron Trigger looping the batched form (see below)
 *   - Vercel Cron: { "crons": [{ "path": "/api/cron/billing", "schedule": "0 3 * * *" }] }
 *   - Supabase pg_cron + pg_net http POST to this URL
 *   - Any external cron hitting it with the secret
 *
 * Batching (for wall-clock/CPU-limited runtimes like Cloudflare Workers):
 * pass `?limit=N` to process at most N due rows per call. The response's
 * `nextCursor` (last processed row id) is passed back as `?cursor=` to
 * continue; loop until `done: true`. Batches paginate by row id so charge
 * failures inside one day's loop are never re-attempted by later batches.
 * Omit `limit` for the legacy single-call unbounded run.
 *
 * Auth: requires `Authorization: Bearer $CRON_SECRET` (or `?secret=` for
 * schedulers that can't set headers). Refuses to run when CRON_SECRET is
 * unset so the charge path can never be publicly triggerable. Triggering it
 * more than once concurrently is safe-ish (invoice idempotency prevents
 * double side effects) but pointless — schedule it once.
 *
 * Tracing: every call carries a request id (see resolveRequestId) that is
 * prefixed onto each log line, echoed in the response body/`x-request-id`
 * header, and persisted onto every subscription row the run touches as
 * `request_payload.lastBillingRun` — so a row's last billing attempt joins
 * straight back to the logs of the invocation that made it.
 */

/** Log-safe id: printable, no newlines/spaces, bounded length. */
function sanitizeRequestId(value: string): string {
  return value.replace(/[^A-Za-z0-9._:-]/g, "").slice(0, 120);
}

/**
 * Correlation id for this call. Prefers an id the caller already traces by —
 * the billing worker's `x-request-id` (run id + batch number), or Cloudflare's
 * `cf-ray` — so worker logs, dashboard logs, and the DB marker all line up.
 * Mints one when the scheduler supplies nothing. Caller-supplied values are
 * sanitized: they land in logs and in a jsonb column.
 */
function resolveRequestId(req: Request, url: URL): string {
  const supplied =
    req.headers.get("x-request-id") ||
    url.searchParams.get("requestId") ||
    req.headers.get("cf-ray") ||
    "";
  const clean = sanitizeRequestId(supplied.trim());
  return clean || `bill_${randomUUID()}`;
}

function trace(
  requestId: string,
  message: string,
  extra?: Record<string, unknown>,
): void {
  const line = `[billing-cron ${requestId}] ${message}`;
  if (extra) console.log(line, extra);
  else console.log(line);
}

async function handle(req: Request): Promise<Response> {
  const url = new URL(req.url);
  const requestId = resolveRequestId(req, url);
  const headers = { "x-request-id": requestId };

  const secret = process.env.CRON_SECRET?.trim();
  if (!secret) {
    console.error(
      `[billing-cron ${requestId}] refused: CRON_SECRET is not configured`,
    );
    return NextResponse.json(
      { error: "CRON_SECRET is not configured.", requestId },
      { status: 503, headers },
    );
  }

  const provided =
    req.headers
      .get("authorization")
      ?.replace(/^Bearer\s+/i, "")
      .trim() ||
    url.searchParams.get("secret")?.trim() ||
    "";
  const a = Buffer.from(secret);
  const b = Buffer.from(provided);
  if (a.length !== b.length || !timingSafeEqual(a, b)) {
    console.warn(`[billing-cron ${requestId}] rejected: bad or missing secret`);
    return NextResponse.json(
      { error: "Unauthorized.", requestId },
      { status: 401, headers },
    );
  }

  if (!isDbConfigured() || !hasSkipCash()) {
    console.error(
      `[billing-cron ${requestId}] refused: billing is not configured`,
    );
    return NextResponse.json(
      { error: "Billing is not configured.", requestId },
      { status: 503, headers },
    );
  }

  // Optional batching: ?limit=N (clamped to [1, 500]) + ?cursor=<row id>.
  const rawLimit = Number(url.searchParams.get("limit"));
  const limit =
    Number.isFinite(rawLimit) && rawLimit > 0
      ? Math.min(Math.floor(rawLimit), 500)
      : undefined;
  const cursor = url.searchParams.get("cursor")?.trim() || undefined;

  const startedAt = Date.now();
  trace(requestId, "batch start", {
    limit: limit ?? "unbounded",
    cursor: cursor ?? null,
  });
  try {
    const summary = await runDueBilling(new Date(), {
      limit,
      cursor,
      requestId,
    });
    const tookMs = Date.now() - startedAt;
    trace(requestId, "batch done", { tookMs, ...summary });
    return NextResponse.json(
      { ok: true, tookMs, ...summary, requestId },
      { headers },
    );
  } catch (error) {
    // The engine handles per-row failures itself; reaching here means the run
    // as a whole broke (DB down, etc.). Surface the id so the 500 is traceable.
    console.error(`[billing-cron ${requestId}] batch failed`, error);
    throw error;
  }
}

export async function POST(req: Request): Promise<Response> {
  return await handle(req);
}

// Some schedulers (Vercel Cron included) only issue GETs.
export async function GET(req: Request): Promise<Response> {
  return await handle(req);
}
