import "server-only";

import { and, eq, inArray, sql } from "drizzle-orm";

import { getDb } from "@/lib/db";
import { campaignRecipients, campaigns, contacts, waTemplates } from "@/lib/db/schema";

import { sendOwnerAlert } from "./alerts";
import { resolveWhatsAppConnection, type WaConnection } from "./connection";
import { funnelRates, type FunnelCounts } from "./engine";
import { sendTemplateMessage } from "./meta-client";
import { backoffSeconds, MAX_SEND_ATTEMPTS } from "./send-errors";
import {
  buildTemplateSendPayload,
  summarizeComponents,
  type ComponentsSummary,
} from "./template-schema";
import { toSendParams, type SendValues } from "./variables";

/**
 * The campaign send queue.
 *
 * A campaign is a set of `campaign_recipients` rows. This module drains them:
 *
 *  - SCHEDULED campaigns whose time has come become SENDING (one atomic UPDATE).
 *  - A batch is CLAIMED with `FOR UPDATE SKIP LOCKED` and flipped to `sending` in
 *    the same statement, so two overlapping runs (cron + "send now", or two cron
 *    ticks) can never pick the same row.
 *  - NEVER DOUBLE-SEND is enforced three ways: (campaign_id, to_address) is unique;
 *    a row is only sent from `sending`, which only the claim can set; and a result
 *    we cannot read (timeout, no message id) becomes `unknown` - it is NOT put back
 *    in the queue, because the message may already be on its way.
 *  - Only a definite "Meta did not accept this" with a transient code (rate limit,
 *    5xx...) goes back to `queued`, after a growing delay, at most MAX_SEND_ATTEMPTS.
 *  - Opt-outs are re-checked at send time. A customer who replies STOP while the
 *    campaign is running is skipped, not messaged.
 *  - A campaign-level problem (template paused, payment failed, token expired)
 *    pauses the whole campaign instead of failing every recipient one by one.
 */

const CLAIM_BATCH = 40;
const CONCURRENCY = 10;
const STUCK_SENDING_MINUTES = 10;
const TIME_BUDGET_MS = 40_000;

type Claimed = {
  id: string;
  campaign_id: string;
  contact_id: string | null;
  to_address: string;
  attempts: number;
  template_variables: SendVars;
};

export type SendVars = Partial<SendValues>;

export type ProcessSummary = {
  campaignsTouched: number;
  sent: number;
  failed: number;
  retried: number;
  skipped: number;
  paused: number;
};

/** Run one pass. `campaignId` limits it to a single campaign ("send now" kick-off). */
export async function processCampaigns(opts: { campaignId?: string } = {}): Promise<ProcessSummary> {
  const db = getDb();
  const out: ProcessSummary = { campaignsTouched: 0, sent: 0, failed: 0, retried: 0, skipped: 0, paused: 0 };
  const deadline = Date.now() + TIME_BUDGET_MS;

  // 1. Due scheduled campaigns start now (atomic: a second run matches nothing).
  await db.execute(sql`
    update campaigns
       set status = 'SENDING', started_at = coalesce(started_at, now()), updated_at = now()
     where channel = 'WHATSAPP' and status = 'SCHEDULED' and is_deleted = false
       and scheduled_at <= now()
       ${opts.campaignId ? sql`and id = ${opts.campaignId}` : sql``}
  `);

  // 2. A send that never reported back is unknown, not queued: it may have gone out.
  await db.execute(sql`
    update campaign_recipients r
       set status = 'unknown', locked_at = null,
           error = 'No answer from Meta before the server stopped. The message may or may not have been sent, so it was not retried.'
      from campaigns c
     where r.campaign_id = c.id and c.channel = 'WHATSAPP'
       and r.status = 'sending' and r.locked_at < now() - make_interval(mins => ${STUCK_SENDING_MINUTES})
  `);

  const active = await db
    .select({ id: campaigns.id, teamId: campaigns.teamId, templateId: campaigns.waTemplateId, connectionId: campaigns.waConnectionId })
    .from(campaigns)
    .where(
      and(
        eq(campaigns.channel, "WHATSAPP"),
        eq(campaigns.status, "SENDING"),
        eq(campaigns.isDeleted, false),
        opts.campaignId ? eq(campaigns.id, opts.campaignId) : undefined,
      ),
    )
    .limit(20);

  for (const c of active) {
    if (Date.now() > deadline) break;
    out.campaignsTouched++;
    try {
      await runCampaign(c, out, deadline);
    } catch (e) {
      // One broken campaign must not stop the others; it is retried next tick.
      console.error("whatsapp_campaign_run_failed", { campaignId: c.id, error: e instanceof Error ? e.message : String(e) });
    }
  }
  return out;
}

async function pauseCampaign(campaignId: string, reason: string) {
  const paused = (await getDb().execute(sql`
    update campaigns
       set status = 'PAUSED', updated_at = now(),
           stats = jsonb_set(coalesce(stats, '{}'::jsonb), '{pauseReason}', to_jsonb(${reason}::text))
     where id = ${campaignId} and status = 'SENDING'
    returning team_id as "teamId", name, automation_id as "automationId"
  `)) as unknown as { teamId: string; name: string; automationId: string | null }[];
  const c = paused[0];
  if (c && !c.automationId) await sendOwnerAlert(c.teamId, { kind: "campaign_paused", name: c.name, reason });
}

async function runCampaign(
  c: { id: string; teamId: string; templateId: string | null; connectionId: string | null },
  out: ProcessSummary,
  deadline: number,
) {
  const db = getDb();
  if (!c.templateId) return void (await pauseCampaign(c.id, "This campaign has no template."), out.paused++);

  const [tpl] = await db
    .select()
    .from(waTemplates)
    .where(and(eq(waTemplates.id, c.templateId), eq(waTemplates.teamId, c.teamId), eq(waTemplates.isDeleted, false)))
    .limit(1);
  if (!tpl || tpl.status !== "APPROVED") {
    await pauseCampaign(c.id, "The template isn't approved any more (it may have been paused or deleted at Meta). Fix the template, then resume.");
    out.paused++;
    return;
  }
  const resolved = await resolveWhatsAppConnection(c.teamId, c.connectionId);
  if (!resolved.ok) {
    await pauseCampaign(c.id, resolved.error);
    out.paused++;
    return;
  }
  const conn = resolved.connection;
  const summary = summarizeComponents(tpl.components);

  for (;;) {
    if (Date.now() > deadline) return;
    const claimed = await claimBatch(c.id);
    if (claimed.length === 0) break;

    // Re-check consent right before sending.
    const contactIds = claimed.map((r) => r.contact_id).filter((x): x is string => !!x);
    const optedOut = new Set<string>();
    if (contactIds.length) {
      const rows = await db
        .select({ id: contacts.id })
        .from(contacts)
        .where(and(inArray(contacts.id, contactIds), eq(contacts.teamId, c.teamId), eq(contacts.waOptInStatus, "opted_out")));
      for (const r of rows) optedOut.add(r.id);
    }

    const toSend: Claimed[] = [];
    for (const r of claimed) {
      if (r.contact_id && optedOut.has(r.contact_id)) {
        await db.execute(sql`update campaign_recipients set status = 'skipped', error = 'Opted out before this message was sent.', locked_at = null where id = ${r.id}`);
        out.skipped++;
      } else toSend.push(r);
    }

    let halted = false;
    for (let i = 0; i < toSend.length && !halted; i += CONCURRENCY) {
      const slice = toSend.slice(i, i + CONCURRENCY);
      const results = await Promise.all(slice.map((r) => sendOne(r, tpl.name, tpl.language, summary, conn, out)));
      if (results.some((h) => h)) halted = true;
      if (halted) {
        // Put anything not yet attempted back, untouched.
        const rest = toSend.slice(i + CONCURRENCY).map((r) => r.id);
        if (rest.length) {
          await db
            .update(campaignRecipients)
            .set({ status: "queued", lockedAt: null, attempts: sql`greatest(${campaignRecipients.attempts} - 1, 0)` })
            .where(and(inArray(campaignRecipients.id, rest), eq(campaignRecipients.status, "sending")));
        }
      }
    }
    if (halted) {
      out.paused++;
      break;
    }
  }

  await finishIfDone(c.id);
  await refreshCampaignStats(c.id);
}

async function claimBatch(campaignId: string): Promise<Claimed[]> {
  const rows = (await getDb().execute(sql`
    update campaign_recipients
       set status = 'sending', locked_at = now(), attempts = attempts + 1
     where id in (
       select id from campaign_recipients
        where campaign_id = ${campaignId} and status = 'queued'
          and (next_attempt_at is null or next_attempt_at <= now())
        order by created_at
        limit ${CLAIM_BATCH}
        for update skip locked
     )
    returning id, campaign_id, contact_id, to_address, attempts, template_variables
  `)) as unknown as Claimed[];
  return rows;
}

/** Sends one recipient. Returns true when the whole campaign must stop. */
async function sendOne(
  r: Claimed,
  name: string,
  language: string,
  summary: ComponentsSummary,
  conn: WaConnection,
  out: ProcessSummary,
): Promise<boolean> {
  const db = getDb();
  const v = r.template_variables ?? {};
  const params = { ...toSendParams(v), flowToken: r.id };
  const payload = buildTemplateSendPayload({ to: r.to_address, name, language, summary, params });
  const res = await sendTemplateMessage(conn.auth, conn.phoneNumberId, payload);

  if (res.kind === "accepted") {
    await db.execute(sql`
      update campaign_recipients
         set status = 'sent', wa_message_id = ${res.messageId}, sent_at = now(), locked_at = null, error = null, error_code = null
       where id = ${r.id}
    `);
    out.sent++;
    return false;
  }

  if (res.kind === "unknown") {
    await db.execute(sql`update campaign_recipients set status = 'unknown', locked_at = null, error = ${res.message} where id = ${r.id}`);
    out.failed++;
    return false;
  }

  // Meta answered and refused.
  if (res.optOut && r.contact_id) {
    await db.execute(sql`
      update contacts set wa_opt_in_status = 'opted_out', wa_opted_out_at = now(),
             wa_opt_in_source = 'WhatsApp reported the customer stopped marketing messages', updated_at = now()
       where id = ${r.contact_id}
    `);
  }
  if (res.retry && r.attempts < MAX_SEND_ATTEMPTS && !res.haltCampaign) {
    const delay = backoffSeconds(r.attempts, res.retryAfterSec);
    await db.execute(sql`
      update campaign_recipients
         set status = 'queued', locked_at = null, error = ${res.message}, error_code = ${res.code != null ? String(res.code) : null},
             next_attempt_at = now() + make_interval(secs => ${delay})
       where id = ${r.id}
    `);
    out.retried++;
    return false;
  }
  if (res.haltCampaign) {
    // Not this customer's fault: keep the recipient queued and stop the campaign.
    await db.execute(sql`update campaign_recipients set status = 'queued', locked_at = null, attempts = greatest(attempts - 1, 0) where id = ${r.id}`);
    await pauseCampaign(r.campaign_id, res.message);
    return true;
  }
  await db.execute(sql`
    update campaign_recipients
       set status = 'failed', locked_at = null, error = ${res.message}, error_code = ${res.code != null ? String(res.code) : null}
     where id = ${r.id}
  `);
  out.failed++;
  return false;
}

async function finishIfDone(campaignId: string) {
  const [row] = (await getDb().execute(sql`
    select count(*) filter (where status in ('queued','sending'))::int as open,
           count(*) filter (where status in ('sent','delivered','read','unknown'))::int as ok
      from campaign_recipients where campaign_id = ${campaignId}
  `)) as unknown as { open: number; ok: number }[];
  if (!row || row.open > 0) return;
  const done = (await getDb().execute(sql`
    update campaigns
       set status = ${row.ok > 0 ? "SENT" : "FAILED"}::campaign_status_enum, completed_at = now(), sent_at = now(), updated_at = now()
     where id = ${campaignId} and status = 'SENDING'
    returning team_id as "teamId", name, automation_id as "automationId"
  `)) as unknown as { teamId: string; name: string; automationId: string | null }[];
  // Only the campaign that really just finished is announced (the update matches once), and not the
  // hidden campaigns that automations create behind the scenes.
  const c = done[0];
  if (c && !c.automationId) {
    const [t] = (await getDb().execute(sql`select count(*)::int as total from campaign_recipients where campaign_id = ${campaignId}`)) as unknown as { total: number }[];
    await sendOwnerAlert(
      c.teamId,
      row.ok > 0 ? { kind: "campaign_sent", name: c.name, sent: row.ok, total: t?.total ?? row.ok } : { kind: "campaign_failed", name: c.name },
    );
  }
}

/** Counts per outcome - the one query behind the list cards and the report. */
export async function getFunnelCounts(campaignId: string): Promise<FunnelCounts> {
  const [r] = (await getDb().execute(sql`
    select count(*)::int as total,
      count(*) filter (where status = 'skipped')::int as skipped,
      count(*) filter (where status in ('queued','sending'))::int as queued,
      count(*) filter (where status in ('sent','delivered','read'))::int as sent,
      count(*) filter (where status in ('delivered','read'))::int as delivered,
      count(*) filter (where status = 'read')::int as read,
      count(*) filter (where status = 'failed')::int as failed,
      count(*) filter (where status = 'unknown')::int as unknown,
      count(*) filter (where replied_at is not null)::int as replied,
      count(*) filter (where clicked_at is not null)::int as clicked,
      count(*) filter (where opted_out_at is not null)::int as "optedOut"
    from campaign_recipients where campaign_id = ${campaignId}
  `)) as unknown as FunnelCounts[];
  return r;
}

/** Mirror the funnel onto campaigns.stats so the list page is a single cheap query. */
export async function refreshCampaignStats(campaignId: string) {
  const c = await getFunnelCounts(campaignId);
  const rates = funnelRates(c);
  const [fa] = (await getDb().execute(sql`select count(*)::int as n from wa_flow_responses where campaign_id = ${campaignId}`)) as unknown as { n: number }[];
  await getDb().execute(sql`
    update campaigns
       set stats = coalesce(stats, '{}'::jsonb) || ${JSON.stringify({
         total: c.total, sent: c.sent, delivered: c.delivered, read: c.read, opened: c.read, clicked: c.clicked,
         failed: c.failed, skipped: c.skipped, replied: c.replied, optedOut: c.optedOut, unknown: c.unknown, queued: c.queued,
         deliveredRate: rates.deliveredRate, readRate: rates.readRate, formAnswers: fa?.n ?? 0,
       })}::jsonb
     where id = ${campaignId}
  `);
}
