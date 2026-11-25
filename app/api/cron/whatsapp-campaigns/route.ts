import { NextResponse } from "next/server";
import { timingSafeEqual } from "node:crypto";

import { isDbConfigured } from "@/lib/db";
import { runAutomations } from "@/lib/whatsapp-campaigns/automations";
import { processCampaigns } from "@/lib/whatsapp-campaigns/sender";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

/**
 * WhatsApp campaign worker tick - starts scheduled campaigns that are due and
 * sends the next batches of every running campaign.
 *
 * Run it EVERY MINUTE (same contract as /api/cron/billing and booking-holds):
 *   - Vercel Cron: { "path": "/api/cron/whatsapp-campaigns", "schedule": "* * * * *" }
 *   - Cloudflare Worker Cron Trigger, or Supabase pg_cron + pg_net
 * Auth: `Authorization: Bearer $CRON_SECRET` (or `?secret=`). Refuses to run when
 * CRON_SECRET is unset, so it can never be triggered anonymously.
 *
 * Safe to overlap: batches are claimed with FOR UPDATE SKIP LOCKED, so two ticks
 * (or a tick and a "Send now") never send the same message twice. "Send now" also
 * starts sending immediately on its own; this tick is what keeps a large campaign
 * moving after that first batch and what fires scheduled ones on time.
 */

async function handle(req: Request): Promise<Response> {
  const secret = process.env.CRON_SECRET?.trim();
  if (!secret) {
    return NextResponse.json({ error: "CRON_SECRET is not configured." }, { status: 503 });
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
    return NextResponse.json({ error: "Database is not configured." }, { status: 503 });
  }

  // Automations first (they queue recipients), then the send queue drains them. An automation
  // problem must never stop campaigns from sending.
  let automations = null;
  try {
    automations = await runAutomations();
  } catch (e) {
    console.error("whatsapp_automations_failed", { error: e instanceof Error ? e.message : String(e) });
  }
  const summary = await processCampaigns();
  return NextResponse.json({ ok: true, ...summary, automations, ranAt: new Date().toISOString() });
}

export async function POST(req: Request): Promise<Response> {
  return handle(req);
}

export async function GET(req: Request): Promise<Response> {
  return handle(req);
}
