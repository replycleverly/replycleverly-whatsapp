import "server-only";

import { and, eq, sql } from "drizzle-orm";

import { getDb } from "@/lib/db";
import { channelConnections } from "@/lib/db/schema";

import { decideStatus, timestampColumns } from "./engine";
import { classifyOptOut } from "./opt-out";
import { classifySendError } from "./send-errors";
import { recordFlowResponse } from "./flow-responses";
import { enrolFromMessage } from "./journeys";
import { describeOrder, recordRecipientEvent, type InboundOrder } from "./recipient-events";
import { sendOwnerAlert } from "./alerts";
import { refreshCampaignStats } from "./sender";
import { sendUnsubscribeConfirmation } from "./unsubscribe-reply";
import { humanizeRejection } from "./template-status";

/**
 * Meta webhook events that matter to WhatsApp Campaigns.
 *
 * The chat worker (workers/rc-widget-websocket, routes/channel-webhook.ts) is the
 * single public WhatsApp webhook. It has ALREADY verified Meta's
 * X-Hub-Signature-256 before forwarding anything here, and it posts the three
 * kinds of event below to /api/internal/whatsapp-campaigns/event, authenticated
 * with the shared RC_API_KEY. Nothing in this file trusts a team id from the
 * request: the team is always derived from the phone-number id / WABA id.
 *
 * Payload shapes are Meta's (messages webhook `statuses[]`, `messages[]`, and the
 * `message_template_status_update` field - see docs/whatsapp-campaigns-meta-api.md).
 */

export type StatusItem = {
  id?: string;
  status?: string;
  timestamp?: string;
  recipient_id?: string;
  errors?: { code?: number; title?: string; message?: string; error_data?: { details?: string } }[];
};

export type InboundMessage = {
  id?: string;
  from?: string;
  type?: string;
  text?: { body?: string };
  button?: { text?: string; payload?: string };
  interactive?: {
    type?: string;
    button_reply?: { title?: string; id?: string };
    /** A customer submitted a Flow (form): `response_json` is a JSON string of their answers. */
    nfm_reply?: { response_json?: string; body?: string; name?: string };
  };
  context?: { id?: string };
  /** A customer sent their cart from a catalog / multi-product message. */
  order?: InboundOrder;
};

export type TemplateStatusValue = {
  event?: string;
  message_template_id?: number | string;
  message_template_name?: string;
  message_template_language?: string;
  reason?: string | null;
  rejection_info?: { reason?: string; recommendation?: string };
};

export type WaEvent =
  | { type: "statuses"; phoneNumberId: string; statuses: StatusItem[] }
  | { type: "inbound"; phoneNumberId: string; message: InboundMessage }
  | { type: "template_status"; wabaId: string; value: TemplateStatusValue };

export type EventResult = { handled: boolean; detail?: string };

export async function handleWhatsAppEvent(ev: WaEvent): Promise<EventResult> {
  switch (ev.type) {
    case "statuses":
      return handleStatuses(ev.phoneNumberId, ev.statuses ?? []);
    case "inbound":
      return handleInbound(ev.phoneNumberId, ev.message ?? {});
    case "template_status":
      return handleTemplateStatus(ev.wabaId, ev.value ?? {});
    default:
      return { handled: false, detail: "unknown event type" };
  }
}

async function connectionForPhoneNumber(phoneNumberId: string): Promise<{ teamId: string; connectionId: string } | null> {
  const [row] = await getDb()
    .select({ teamId: channelConnections.teamId, connectionId: channelConnections.id })
    .from(channelConnections)
    .where(and(eq(channelConnections.channel, "whatsapp"), eq(channelConnections.externalId, phoneNumberId)))
    .limit(1);
  return row ?? null;
}

async function teamForPhoneNumber(phoneNumberId: string): Promise<string | null> {
  return (await connectionForPhoneNumber(phoneNumberId))?.teamId ?? null;
}

/* ───────────────────────────── message statuses ───────────────────────────── */

async function handleStatuses(phoneNumberId: string, statuses: StatusItem[]): Promise<EventResult> {
  const teamId = await teamForPhoneNumber(phoneNumberId);
  if (!teamId) return { handled: false, detail: "unknown phone number" };
  const db = getDb();
  const touched = new Set<string>();

  for (const s of statuses) {
    if (!s.id || !s.status) continue;
    const [r] = (await db.execute(sql`
      select r.id, r.status, r.campaign_id as "campaignId", r.contact_id as "contactId"
        from campaign_recipients r join campaigns c on c.id = r.campaign_id
       where r.wa_message_id = ${s.id} and c.team_id = ${teamId}
       limit 1
    `)) as unknown as { id: string; status: string; campaignId: string; contactId: string | null }[];
    if (!r) continue; // not a campaign message (a normal inbox reply) - nothing to do

    const decision = decideStatus(r.status, s.status);
    if (!decision.apply) continue;
    // ISO string + explicit cast: a raw JS Date inside sql`` has no type for the driver.
    const atMs = Number(s.timestamp) * 1000;
    const at = (Number.isFinite(atMs) && atMs > 0 ? new Date(atMs) : new Date()).toISOString();

    if (decision.status === "failed") {
      const e = s.errors?.[0];
      const info = classifySendError(e?.code ?? null, null, e?.error_data?.details ?? e?.message ?? e?.title);
      await db.execute(sql`
        update campaign_recipients set status = 'failed', error = ${info.message}, error_code = ${e?.code != null ? String(e.code) : null}
         where id = ${r.id}
      `);
      if (info.optOut && r.contactId) {
        await db.execute(sql`
          update contacts set wa_opt_in_status = 'opted_out', wa_opted_out_at = now(),
                 wa_opt_in_source = 'WhatsApp reported the customer stopped marketing messages', updated_at = now()
           where id = ${r.contactId} and team_id = ${teamId}
        `);
      }
    } else {
      const cols = timestampColumns(decision.status);
      await db.execute(sql`
        update campaign_recipients set status = ${decision.status},
          sent_at = ${cols.includes("sentAt") ? sql`coalesce(sent_at, ${at}::timestamptz)` : sql`sent_at`},
          delivered_at = ${cols.includes("deliveredAt") ? sql`coalesce(delivered_at, ${at}::timestamptz)` : sql`delivered_at`},
          read_at = ${cols.includes("readAt") ? sql`coalesce(read_at, ${at}::timestamptz)` : sql`read_at`},
          error = null, error_code = null
         where id = ${r.id}
      `);
    }
    touched.add(r.campaignId);
  }
  for (const id of touched) await refreshCampaignStats(id);
  return { handled: true, detail: `${touched.size} campaign(s) updated` };
}

/* ───────────────────────────── inbound messages ───────────────────────────── */

const REPLY_WINDOW_HOURS = 72;
const OPT_OUT_LOOKBACK_DAYS = 14;

async function handleInbound(phoneNumberId: string, m: InboundMessage): Promise<EventResult> {
  const conn = await connectionForPhoneNumber(phoneNumberId);
  const teamId = conn?.teamId ?? null;
  const digits = (m.from ?? "").replace(/\D/g, "");
  if (!conn || !teamId || !digits) return { handled: false };
  let confirmation: "sent" | "disabled" | "failed" | "n/a" = "n/a";
  const db = getDb();

  const label = m.text?.body ?? m.button?.text ?? m.interactive?.button_reply?.title ?? "";
  const payload = m.button?.payload ?? m.interactive?.button_reply?.id ?? "";
  const isButton = m.type === "button" || m.type === "interactive";
  const contextId = m.context?.id ?? null;

  // STOP means "stop my CAMPAIGN messages", so it only counts for someone who has actually received
  // one. A customer chatting to the AI who types "stop" or "cancel" about something else must not be
  // silently unsubscribed. Clear phrases (STOP, unsubscribe ...) count once the customer has ever been
  // sent a campaign message; ambiguous words (cancel, end, quit ...) only when they are answering a
  // campaign message or got one in the last 24 hours.
  const strength = classifyOptOut(label) ?? classifyOptOut(payload);
  let stop = false;
  if (strength) {
    const [seen] = (await db.execute(sql`
      select
        exists(select 1 from campaign_recipients r join campaigns c on c.id = r.campaign_id
                where c.team_id = ${teamId} and r.to_address = ${digits} and r.sent_at is not null) as ever,
        exists(select 1 from campaign_recipients r join campaigns c on c.id = r.campaign_id
                where c.team_id = ${teamId} and r.to_address = ${digits}
                  and r.sent_at > now() - interval '24 hours') as recent,
        ${contextId
          ? sql`exists(select 1 from campaign_recipients r join campaigns c on c.id = r.campaign_id
                        where c.team_id = ${teamId} and r.wa_message_id = ${contextId})`
          : sql`false`} as direct
    `)) as unknown as { ever: boolean; recent: boolean; direct: boolean }[];
    stop = strength === "clear" ? seen.ever || seen.direct : seen.direct || seen.recent;
  }

  // Attribute the reply (and a button tap) to the campaign message it answers:
  // exact when the customer replied to that message, else the latest within 72h.
  // A STOP is not engagement with the offer, so it is counted as an opt-out only (below), never
  // as a reply or a button click.
  const attributed = stop
    ? []
    : ((await db.execute(sql`
    update campaign_recipients r
       set replied_at = coalesce(r.replied_at, now()),
           clicked_at = ${isButton ? sql`coalesce(r.clicked_at, now())` : sql`r.clicked_at`}
      from campaigns c
     where r.campaign_id = c.id and c.team_id = ${teamId}
       and r.id = (
         select r2.id from campaign_recipients r2 join campaigns c2 on c2.id = r2.campaign_id
          where c2.team_id = ${teamId}
            and ( ${contextId ? sql`r2.wa_message_id = ${contextId}` : sql`false`}
               or ( r2.to_address = ${digits} and r2.sent_at > now() - make_interval(hours => ${REPLY_WINDOW_HOURS}) ) )
          order by (r2.wa_message_id = ${contextId ?? ""}) desc, r2.sent_at desc nulls last
          limit 1 )
    returning r.campaign_id as "campaignId", r.id as "recipientId", r.contact_id as "contactId"
  `)) as unknown as { campaignId: string; recipientId: string; contactId: string | null }[]);

  const touched = new Set(attributed.map((a) => a.campaignId));

  // Keep what the customer did with the message: the reply they wrote or the button they tapped.
  const mine = attributed[0];
  if (mine && !stop && !m.interactive?.nfm_reply) {
    const isTap = m.type === "button" || !!m.interactive?.button_reply;
    const isOrder = m.type === "order";
    await recordRecipientEvent({
      teamId,
      campaignId: mine.campaignId,
      recipientId: mine.recipientId,
      kind: isOrder ? "order" : isTap ? "button" : "reply",
      detail: isOrder ? describeOrder(m.order) : label || (m.type && m.type !== "text" ? `(${m.type} message)` : ""),
      sourceId: m.id ?? null,
    });
  }

  // A submitted Flow (form): keep the answers with the campaign message they came from.
  let formSaved = false;
  const nfm = m.interactive?.nfm_reply;
  if (!stop && nfm?.response_json) {
    const saved = await recordFlowResponse({
      teamId,
      fromDigits: digits,
      messageId: m.id ?? null,
      responseJson: nfm.response_json,
      attributed,
    });
    if (saved?.campaignId) touched.add(saved.campaignId);
    formSaved = !!saved?.stored;
  }

  if (stop) {
    // 1. Opt the customer out everywhere in this business.
    const changed = (await db.execute(sql`
      update contacts
         set wa_opt_in_status = 'opted_out', wa_opted_out_at = now(),
             wa_opt_in_source = 'Customer replied STOP', updated_at = now()
       where team_id = ${teamId} and is_deleted = false and phone is not null
         and regexp_replace(phone, '\\D', '', 'g') = ${digits}
         and wa_opt_in_status <> 'opted_out'
      returning id
    `)) as unknown as unknown[];
    // Anyone waiting in a drip or journey leaves it on the next tick instead of when their wait ends.
    if (changed.length > 0) {
      try {
        const ids = (changed as unknown as { id: string }[]).map((c) => c.id);
        await db.execute(sql`
          update wa_automation_enrollments set next_run_at = now(), updated_at = now()
           where team_id = ${teamId} and status = 'active'
             and contact_id in (select x::uuid from jsonb_array_elements_text(${JSON.stringify(ids)}::jsonb) as x)
        `);
      } catch (err) {
        console.error("whatsapp_optout_wake_failed", { error: err instanceof Error ? err.message : String(err) });
      }
    }
    // Confirm ONLY when this delivery is what unsubscribed them: a redelivered webhook finds
    // them already opted out, changes nothing, and so sends nothing.
    if (changed.length > 0) {
      confirmation = await sendUnsubscribeConfirmation({
        teamId,
        connectionId: conn.connectionId,
        to: digits,
        customerText: label || payload,
      });
    }
    // 2. Count it against the campaign(s) they recently received.
    const recent = (await db.execute(sql`
      update campaign_recipients r set opted_out_at = coalesce(r.opted_out_at, now())
        from campaigns c
       where r.campaign_id = c.id and c.team_id = ${teamId} and r.to_address = ${digits}
         and r.sent_at > now() - make_interval(days => ${OPT_OUT_LOOKBACK_DAYS})
      returning r.campaign_id as "campaignId", r.id as "recipientId"
    `)) as unknown as { campaignId: string; recipientId: string }[];
    recent.forEach((x) => touched.add(x.campaignId));
    for (const x of recent) {
      await recordRecipientEvent({ teamId, campaignId: x.campaignId, recipientId: x.recipientId, kind: "opted_out", detail: label || payload, sourceId: m.id ?? null });
    }
    // 3. Nothing further is sent to them from any campaign still in the queue.
    const skipped = (await db.execute(sql`
      update campaign_recipients r set status = 'skipped', error = 'Opted out before this message was sent.'
        from campaigns c
       where r.campaign_id = c.id and c.team_id = ${teamId} and r.to_address = ${digits} and r.status = 'queued'
      returning r.campaign_id as "campaignId"
    `)) as unknown as { campaignId: string }[];
    skipped.forEach((x) => touched.add(x.campaignId));
  }

  // A journey may start with a word the customer types. Never for a STOP.
  if (!stop && m.type === "text" && m.text?.body) {
    await enrolFromMessage({ teamId, connectionId: conn.connectionId, digits, text: m.text.body });
  }

  for (const id of touched) await refreshCampaignStats(id);
  return { handled: true, detail: stop ? (confirmation === "sent" ? "opted out, confirmation sent" : "opted out") : formSaved ? "form answers saved" : touched.size ? "reply attributed" : "no campaign match" };
}

/* ───────────────────────────── template status ───────────────────────────── */

async function handleTemplateStatus(wabaId: string, v: TemplateStatusValue): Promise<EventResult> {
  const metaId = v.message_template_id != null ? String(v.message_template_id) : null;
  const event = (v.event ?? "").toUpperCase();
  if (!metaId || !event) return { handled: false, detail: "incomplete event" };
  const db = getDb();

  // The WABA id (from the webhook entry) pins the template to the right business.
  const conns = await db
    .select({ id: channelConnections.id })
    .from(channelConnections)
    .where(and(eq(channelConnections.channel, "whatsapp"), eq(channelConnections.wabaId, wabaId)));
  if (conns.length === 0) return { handled: false, detail: "unknown WABA" };

  const reason =
    event === "REJECTED"
      ? humanizeRejection(v.reason, v.rejection_info?.recommendation)
      : null;

  // Remember which templates actually CHANGE status, so the owner is told once, not on every repeated webhook.
  const before = (await db.execute(sql`
    select id, team_id as "teamId", name, status
      from wa_templates
     where meta_template_id = ${metaId} and is_deleted = false
       and connection_id in (select id from channel_connections where channel = 'whatsapp' and waba_id = ${wabaId})
  `)) as unknown as { id: string; teamId: string; name: string; status: string }[];

  const res = await db.execute(sql`
    update wa_templates
       set status = ${event}, rejection_reason = ${reason}, last_synced_at = now(), updated_at = now()
     where meta_template_id = ${metaId} and is_deleted = false
       and connection_id in (select id from channel_connections where channel = 'whatsapp' and waba_id = ${wabaId})
    returning id
  `);

  if (event === "APPROVED" || event === "REJECTED") {
    for (const t of before) {
      if (t.status.toUpperCase() === event) continue;
      await sendOwnerAlert(
        t.teamId,
        event === "APPROVED" ? { kind: "template_approved", name: t.name } : { kind: "template_rejected", name: t.name, reason },
      );
    }
  }
  return { handled: true, detail: `${(res as unknown as unknown[]).length} template(s) updated` };
}
