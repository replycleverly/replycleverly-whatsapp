import { NextResponse, after } from "next/server";
import { sql } from "drizzle-orm";

import { getDb } from "@/lib/db";
import { recordRecipientEvent } from "@/lib/whatsapp-campaigns/recipient-events";
import { refreshCampaignStats } from "@/lib/whatsapp-campaigns/sender";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Click tracking for WhatsApp campaign buttons.
 *
 * A tracked "Visit website" button in a template points at
 * <app>/public/r/{{1}}; the sender fills {{1}} with `<recipient token>x<button
 * index>`. When the customer taps it, this route records the click against that
 * recipient and redirects to the destination chosen for the campaign.
 *
 *  - Public on purpose (the customer is not signed in); /public is exempt from
 *    the login gate in lib/supabase/proxy.ts.
 *  - No open redirect: the destination is read from `campaigns.link_targets`
 *    (saved by the business, https only, re-checked here) - nothing in the URL
 *    can choose where it goes. An unknown or malformed token gets a plain 404.
 *  - Link-preview bots, scanners and HEAD requests are redirected but NOT counted,
 *    so "clicked" means a person opened the link. The first click sets
 *    `clicked_at`; every real click bumps `click_count`.
 */

const TOKEN_RE = /^([0-9a-f]{20})x(\d{1,2})$/;
const BOT_RE = /bot|crawl|spider|preview|facebookexternalhit|whatsapp|curl|wget|python|go-http|headless|monitor|scanner|slurp/i;

type Row = { id: string; campaign_id: string; team_id: string; target: string | null };

async function handle(req: Request, params: Promise<{ token: string }>, count: boolean) {
  const { token } = await params;
  const m = TOKEN_RE.exec(token);
  if (!m) return new NextResponse("Link not found.", { status: 404 });
  const [, linkToken, index] = m;

  const [row] = (await getDb().execute(sql`
    select r.id, r.campaign_id, c.team_id, c.link_targets ->> ${index} as target
      from campaign_recipients r join campaigns c on c.id = r.campaign_id
     where r.link_token = ${linkToken} and c.is_deleted = false
     limit 1
  `)) as unknown as Row[];

  let dest: URL | null = null;
  try {
    dest = row?.target ? new URL(row.target) : null;
  } catch {
    dest = null;
  }
  if (!row || !dest || dest.protocol !== "https:") {
    return new NextResponse("Link not found.", { status: 404 });
  }

  const ua = req.headers.get("user-agent") ?? "";
  if (count && ua && !BOT_RE.test(ua)) {
    await getDb().execute(sql`
      update campaign_recipients
         set clicked_at = coalesce(clicked_at, now()), click_count = click_count + 1
       where id = ${row.id}
    `);
    await recordRecipientEvent({ teamId: row.team_id, campaignId: row.campaign_id, recipientId: row.id, kind: "link", detail: dest.href });
    after(() => refreshCampaignStats(row.campaign_id));
  }
  return NextResponse.redirect(dest, 302);
}

export async function GET(req: Request, ctx: { params: Promise<{ token: string }> }) {
  return handle(req, ctx.params, true);
}

export async function HEAD(req: Request, ctx: { params: Promise<{ token: string }> }) {
  return handle(req, ctx.params, false);
}
