import { NextResponse } from "next/server";
import { timingSafeEqual } from "node:crypto";
import { and, eq, lt, sql } from "drizzle-orm";

import { getDb, isDbConfigured } from "@/lib/db";
import { appointments } from "@/lib/db/booking-schema";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

/**
 * Release expired appointment holds — a BACKSTOP, not the mechanism.
 *
 * When the AI offers a time and a visitor picks it, the slot is written `hold`
 * with a short expiry so a second visitor cannot take it mid-conversation.
 * Plenty of chats are then abandoned: the tab closes, the phone rings, nobody
 * answers "shall I confirm?".
 *
 * Correctness does NOT depend on this job. Two things already handle a stale
 * hold on the paths that care:
 *
 *   - READS ignore it. computeAvailableSlots excludes `hold` rows whose expiry
 *     has passed, so an abandoned hold stops removing a slot from what is
 *     offered the moment it lapses.
 *   - WRITES clear it. holdSlot and createManualBooking cancel expired holds on
 *     that calendar in the SAME transaction as the insert, because the
 *     exclusion constraint cannot skip them itself: an index predicate must be
 *     IMMUTABLE, and `now()` is not.
 *
 * That was a deliberate change. A scheduler is configuration that can silently
 * not exist — CRON_SECRET unset, nothing pointed at this URL — and nothing
 * fails loudly when it is missing. Making the booking paths self-healing means
 * forgetting to schedule this is cosmetic rather than a slow outage in which
 * every abandoned chat parks a slot forever.
 *
 * What it is still worth running for: calendars nobody is booking against keep
 * their lapsed holds as rows until something touches them, which makes the
 * dashboard and any reporting show phantom holds. This sweeps those.
 *
 * Cancelling rather than deleting keeps the record that somebody nearly booked
 * and did not, which is worth having when a clinic asks why a slot looked busy.
 *
 * Every 5-15 minutes is plenty; hourly or daily is fine too, now that it is a
 * backstop rather than the mechanism. Any scheduler works (same contract as /api/cron/billing):
 *   - Cloudflare Worker Cron Trigger
 *   - Vercel Cron: { "path": "/api/cron/booking-holds", "schedule": "*\/5 * * * *" }
 *   - Supabase pg_cron + pg_net
 *
 * Auth: `Authorization: Bearer $CRON_SECRET` (or `?secret=`). Refuses to run
 * when CRON_SECRET is unset so it can never be publicly triggered.
 *
 * Idempotent and safe to run concurrently: the UPDATE matches only rows that
 * are still `hold` and already past their expiry, so a second overlapping run
 * simply matches nothing.
 */

const DEFAULT_LIMIT = 500;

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
      { error: "Database is not configured." },
      { status: 503 },
    );
  }

  const limitParam = Number(url.searchParams.get("limit"));
  const limit =
    Number.isFinite(limitParam) && limitParam > 0
      ? Math.min(Math.floor(limitParam), 5000)
      : DEFAULT_LIMIT;

  const now = new Date();
  const db = getDb();

  // Bounded by id so one very busy sweep cannot run away; the next run picks up
  // whatever is left, and being a few minutes late on the remainder is fine.
  const released = await db
    .update(appointments)
    .set({
      status: "cancelled",
      cancelledAt: now,
      cancellationReason: "Hold expired",
    })
    .where(
      and(
        eq(appointments.status, "hold"),
        lt(appointments.holdExpiresAt, now),
        sql`${appointments.id} in (
          select id from ${appointments}
           where status = 'hold' and hold_expires_at < ${now.toISOString()}
           order by hold_expires_at asc
           limit ${limit}
        )`,
      ),
    )
    .returning({ id: appointments.id });

  return NextResponse.json({
    ok: true,
    released: released.length,
    ranAt: now.toISOString(),
  });
}

export async function POST(req: Request): Promise<Response> {
  return handle(req);
}

/** GET too, so schedulers that only issue GETs (Vercel Cron) can drive it. */
export async function GET(req: Request): Promise<Response> {
  return handle(req);
}
