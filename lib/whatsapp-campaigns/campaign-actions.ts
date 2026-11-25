"use server";

import { randomBytes } from "node:crypto";

import { revalidatePath } from "next/cache";
import { after } from "next/server";
import { and, eq, sql } from "drizzle-orm";

import { getDb } from "@/lib/db";
import { campaignRecipients, campaigns, waTemplates } from "@/lib/db/schema";

import { resolveAudience, getTeamTags, type AudienceExclusions } from "./audience";
import { resolveWhatsAppConnection } from "./connection";
import { isRetargetSegment, isValidTimeZone, zonedTimeToUtc, type RetargetSegment } from "./engine";
import { formatCsv } from "./csv";
import { getFlowReport } from "./flow-responses";
import { requireWaAccess, type ActionResult } from "./guard";
import { RETRYABLE_ERROR_CODES } from "./send-errors";
import { sendTemplateMessage, getMessagingLimitTier, tierLimit } from "./meta-client";
import { processCampaigns, refreshCampaignStats } from "./sender";
import { buildTemplateSendPayload, summarizeComponents } from "./template-schema";
import {
  customFieldNames,
  mappingSlots,
  parseProductSections,
  resolveSendValues,
  storedVariables,
  toSendParams,
  type ContactLike,
  type VariableMapping,
} from "./variables";

const CAMPAIGNS_PATH = "/dashboard/marketing/whatsapp/campaigns";

async function loadApprovedTemplate(teamId: string, templateId: string) {
  const [tpl] = await getDb()
    .select()
    .from(waTemplates)
    .where(and(eq(waTemplates.id, templateId), eq(waTemplates.teamId, teamId), eq(waTemplates.isDeleted, false)))
    .limit(1);
  if (!tpl) return { error: "That template wasn't found." } as const;
  if (tpl.status !== "APPROVED") {
    return { error: "Only approved templates can be sent. Wait for Meta to approve this one, then try again." } as const;
  }
  const unsupported = summarizeComponents(tpl.components).unsupportedReason;
  if (unsupported) return { error: unsupported } as const;
  return { tpl } as const;
}

/* ───────────────────────────── step 2 / 3 / 4 data ───────────────────────────── */

export type AudiencePreview = {
  matched: number;
  eligible: number;
  exclusions: AudienceExclusions;
  samples: (ContactLike & { id: string })[];
  customFields: string[];
  tags: { tag: string; count: number }[];
  /** Possible US/Canada (+1) numbers - Meta currently doesn't deliver marketing templates there. */
  northAmericaNumbers: number;
  tier: { name: string; limit: number | null; sentToday: number } | null;
};

export type RetargetInput = { campaignId: string; segment: RetargetSegment } | null | undefined;

function cleanRetarget(r: RetargetInput): { campaignId: string; segment: RetargetSegment } | null {
  if (!r) return null;
  if (!isRetargetSegment(r.segment) || !/^[0-9a-f-]{36}$/i.test(r.campaignId)) return null;
  return { campaignId: r.campaignId, segment: r.segment };
}

export async function previewAudienceAction(input: {
  tags: string[];
  templateId?: string | null;
  retarget?: RetargetInput;
}): Promise<ActionResult<{ preview: AudiencePreview }>> {
  const g = await requireWaAccess("view");
  if ("error" in g) return g;
  const { teamId } = g.ctx;

  const [aud, tags] = await Promise.all([
    resolveAudience(teamId, { tags: input.tags ?? [], retarget: cleanRetarget(input.retarget) }),
    getTeamTags(teamId),
  ]);

  let tier: AudiencePreview["tier"] = null;
  if (input.templateId) {
    const [tpl] = await getDb()
      .select({ connectionId: waTemplates.connectionId })
      .from(waTemplates)
      .where(and(eq(waTemplates.id, input.templateId), eq(waTemplates.teamId, teamId)))
      .limit(1);
    if (tpl) {
      const res = await resolveWhatsAppConnection(teamId, tpl.connectionId);
      if (res.ok) {
        const name = await getMessagingLimitTier(res.connection.auth, res.connection.phoneNumberId);
        if (name) tier = { name, limit: tierLimit(name), sentToday: await sentLast24h(teamId) };
      }
    }
  }

  return {
    success: true,
    preview: {
      matched: aud.matched,
      eligible: aud.eligible.length,
      exclusions: aud.exclusions,
      samples: aud.eligible.slice(0, 5).map((c) => ({
        id: c.id, name: c.name, phone: c.phone, email: c.email, country: c.country, metadata: c.metadata,
      })),
      customFields: customFieldNames(aud.eligible.slice(0, 500)),
      tags,
      northAmericaNumbers: aud.eligible.filter((c) => c.digits.length === 11 && c.digits.startsWith("1")).length,
      tier,
    },
  };
}

/** Unique customers messaged in the last 24h - what Meta's messaging limit counts. */
async function sentLast24h(teamId: string): Promise<number> {
  const [r] = (await getDb().execute(sql`
    select count(distinct r.to_address)::int as n
      from campaign_recipients r join campaigns c on c.id = r.campaign_id
     where c.team_id = ${teamId} and c.channel = 'WHATSAPP'
       and r.sent_at > now() - interval '24 hours'
  `)) as unknown as { n: number }[];
  return r?.n ?? 0;
}

/* ───────────────────────────── create / send / schedule ───────────────────────────── */

export type CampaignInput = {
  name: string;
  templateId: string;
  tags: string[];
  /** Send to people from a previous campaign (instead of / on top of tags). */
  retarget?: RetargetInput;
  mapping: VariableMapping;
  headerMediaUrl?: string;
  schedule: { mode: "now" } | { mode: "later"; date: string; time: string; timezone: string };
};

function httpsUrl(v: string | undefined): string | null {
  try {
    const u = new URL((v ?? "").trim());
    return u.protocol === "https:" && (v ?? "").length <= 2000 ? u.toString() : null;
  } catch {
    return null;
  }
}

/** Extra checks for the new slot kinds: offer end time, map coordinates, https media links. */
function validateSlotValue(slot: { kind: string; label: string }, value: string): string | null {
  const v = value.trim();
  if (slot.kind === "expiry") {
    const ms = Date.parse(v);
    if (!Number.isFinite(ms)) return `“${slot.label}” needs a valid date and time.`;
    if (ms < Date.now() + 10 * 60_000) return "The offer must end at least 10 minutes from now.";
    if (ms > Date.now() + 90 * 86_400_000) return "An offer can run for at most 90 days.";
  }
  if (slot.kind === "location") {
    if (/latitude/i.test(slot.label)) {
      const n = Number(v);
      if (!Number.isFinite(n) || n < -90 || n > 90) return "Latitude must be a number between -90 and 90.";
    }
    if (/longitude/i.test(slot.label)) {
      const n = Number(v);
      if (!Number.isFinite(n) || n < -180 || n > 180) return "Longitude must be a number between -180 and 180.";
    }
  }
  if (slot.kind === "cardmedia" && !httpsUrl(v)) return `“${slot.label}” needs a public link starting with https://`;
  if (slot.kind === "thumb" && !/^[\w.\-:]{1,100}$/.test(v)) return "Choose the thumbnail product (its ID can't contain spaces).";
  if (slot.kind === "sections") {
    const r = parseProductSections(v);
    if (!r.ok) return r.error;
  }
  return null;
}

export async function createCampaignAction(
  input: CampaignInput,
): Promise<ActionResult<{ campaignId: string; queued: number; skipped: number; startsAt: string | null }>> {
  const g = await requireWaAccess("manage");
  if ("error" in g) return g;
  const { teamId, agentId } = g.ctx;

  const name = input.name.trim();
  if (!name) return { error: "Give the campaign a name." };

  const t = await loadApprovedTemplate(teamId, input.templateId);
  if (!t.tpl) return { error: t.error };
  const { tpl } = t;
  const summary = summarizeComponents(tpl.components);

  const resolved = await resolveWhatsAppConnection(teamId, tpl.connectionId);
  if (!resolved.ok) return { error: resolved.error };
  const conn = resolved.connection;

  /* what the template needs from this campaign */
  const slots = mappingSlots(summary);
  const linkTargets: Record<string, string> = {};
  for (const s of slots) {
    const src = input.mapping[s.key];
    if (!src || !src.value.trim()) {
      if (s.optional) continue;
      return { error: `Choose a value for “${s.label}”.` };
    }
    if (s.kind === "link") {
      const url = httpsUrl(src.value);
      if (!url) return { error: `“${s.label}” needs a full website address starting with https://` };
      linkTargets[s.key.replace("link_", "")] = url;
    }
    const slotError = validateSlotValue(s, src.value);
    if (slotError) return { error: slotError };
  }
  const expiry = input.mapping.lto_expiry?.value;
  if (summary.lto?.hasExpiration && expiry && input.schedule.mode === "later") {
    const at = zonedTimeToUtc(input.schedule.date, input.schedule.time, input.schedule.timezone);
    if (at && Date.parse(expiry) <= at.getTime()) return { error: "The offer must end after the campaign is sent." };
  }
  const media = ["IMAGE", "VIDEO", "DOCUMENT"].includes(summary.headerFormat);
  const headerMediaUrl = media ? httpsUrl(input.headerMediaUrl) : null;
  if (media && !headerMediaUrl) {
    return { error: `This template has a ${summary.headerFormat.toLowerCase()} header. Paste the public https:// link to the file to send.` };
  }

  /* schedule */
  let scheduledAt: Date | null = null;
  let timezone: string | null = null;
  if (input.schedule.mode === "later") {
    timezone = input.schedule.timezone;
    if (!isValidTimeZone(timezone)) return { error: "Choose a valid time zone." };
    scheduledAt = zonedTimeToUtc(input.schedule.date, input.schedule.time, timezone);
    if (!scheduledAt) return { error: "Enter a valid date and time." };
    if (scheduledAt.getTime() < Date.now() + 2 * 60_000) return { error: "Pick a time at least a few minutes from now." };
    if (scheduledAt.getTime() > Date.now() + 90 * 86_400_000) return { error: "You can schedule up to 90 days ahead." };
  }

  /* audience - eligibility is decided here and checked again at send time */
  const retarget = cleanRetarget(input.retarget);
  if (input.retarget && !retarget) return { error: "Choose which earlier campaign to re-send to." };
  const aud = await resolveAudience(teamId, { tags: input.tags ?? [], retarget });
  if (aud.eligible.length === 0) {
    return { error: "No contacts in this audience can receive marketing. Contacts need an opt-in recorded on the Contacts page." };
  }

  /* Meta's 24h messaging limit */
  const tierName = await getMessagingLimitTier(conn.auth, conn.phoneNumberId);
  const cap = tierLimit(tierName);
  if (cap != null) {
    const already = await sentLast24h(teamId);
    if (already + aud.eligible.length > cap) {
      return {
        error: `Your WhatsApp number can message ${cap.toLocaleString()} different customers in 24 hours and ${already.toLocaleString()} were already messaged today. This campaign has ${aud.eligible.length.toLocaleString()}. Choose a smaller audience (a tag), or schedule it for tomorrow. The limit rises as your quality stays high.`,
      };
    }
  }

  const db = getDb();
  const [camp] = await db
    .insert(campaigns)
    .values({
      teamId,
      name,
      channel: "WHATSAPP",
      status: scheduledAt ? "SCHEDULED" : "SENDING",
      body: summary.bodyText,
      audienceFilter: { tags: input.tags ?? [], retarget },
      waConnectionId: conn.id,
      waTemplateId: tpl.id,
      variableMapping: { ...input.mapping, ...(headerMediaUrl ? { headerMediaUrl: { type: "text", value: headerMediaUrl } } : {}) },
      linkTargets,
      timezone,
      scheduledAt,
      startedAt: scheduledAt ? null : new Date(),
      createdBy: agentId,
    })
    .returning({ id: campaigns.id });

  /* one recipient row per eligible customer, values frozen now */
  let queued = 0;
  let skipped = 0;
  const rows: (typeof campaignRecipients.$inferInsert)[] = aud.eligible.map((c) => {
    const token = randomBytes(10).toString("hex");
    const r = resolveSendValues(input.mapping, summary, c, headerMediaUrl ?? undefined, token);
    if (!r.ok) {
      skipped++;
      return { campaignId: camp.id, contactId: c.id, toAddress: c.digits, status: "skipped", error: `No value for: ${r.missing.join(", ")}.` };
    }
    queued++;
    return {
      campaignId: camp.id,
      contactId: c.id,
      toAddress: c.digits,
      status: "queued",
      linkToken: Object.keys(linkTargets).length ? token : null,
      templateVariables: storedVariables(r.values),
    };
  });
  for (let i = 0; i < rows.length; i += 500) {
    await db.insert(campaignRecipients).values(rows.slice(i, i + 500)).onConflictDoNothing();
  }
  await refreshCampaignStats(camp.id);

  if (queued === 0) {
    await db.update(campaigns).set({ status: "FAILED", updatedAt: new Date() }).where(eq(campaigns.id, camp.id));
    revalidatePath(CAMPAIGNS_PATH);
    return { error: "Nobody could be sent this message: every contact is missing a value the template needs. Check the contact fields you chose in step 3." };
  }

  // "Send now" starts straight away; the cron tick keeps big campaigns moving.
  if (!scheduledAt) after(() => processCampaigns({ campaignId: camp.id }).then(() => undefined));

  revalidatePath(CAMPAIGNS_PATH);
  return { success: true, campaignId: camp.id, queued, skipped, startsAt: scheduledAt?.toISOString() ?? null };
}

/* ───────────────────────────── test send ───────────────────────────── */

/** Send the template to ONE number (yours) to see it on a real phone before the campaign. */
export async function sendTestMessageAction(input: {
  templateId: string;
  phone: string;
  mapping: VariableMapping;
  headerMediaUrl?: string;
  sample: ContactLike | null;
}): Promise<ActionResult<{ messageId: string }>> {
  const g = await requireWaAccess("manage");
  if ("error" in g) return g;
  const { teamId } = g.ctx;

  const digits = input.phone.replace(/\D/g, "");
  if (digits.length < 8 || digits.length > 15) return { error: "Enter your number with the country code, e.g. +97455123456." };

  const t = await loadApprovedTemplate(teamId, input.templateId);
  if (!t.tpl) return { error: t.error };
  const summary = summarizeComponents(t.tpl.components);
  const resolved = await resolveWhatsAppConnection(teamId, t.tpl.connectionId);
  if (!resolved.ok) return { error: resolved.error };

  const contact: ContactLike = input.sample ?? { name: "Test", phone: input.phone, email: null, country: null };
  const media = ["IMAGE", "VIDEO", "DOCUMENT"].includes(summary.headerFormat);
  const mediaUrl = media ? httpsUrl(input.headerMediaUrl) : null;
  if (media && !mediaUrl) return { error: "Paste the https:// link to the header file first." };

  const r = resolveSendValues(input.mapping, summary, contact, mediaUrl ?? undefined, "0".repeat(20));
  if (!r.ok) return { error: `Fill in: ${r.missing.join(", ")}.` };

  const payload = buildTemplateSendPayload({
    to: digits,
    name: t.tpl.name,
    language: t.tpl.language,
    summary,
    params: toSendParams(r.values),
  });
  const res = await sendTemplateMessage(resolved.connection.auth, resolved.connection.phoneNumberId, payload);
  if (res.kind === "accepted") return { success: true, messageId: res.messageId };
  return { error: res.message };
}

/* ───────────────────────────── pause / resume / delete ───────────────────────────── */

async function ownedCampaign(teamId: string, id: string) {
  const [c] = await getDb()
    .select({ id: campaigns.id, status: campaigns.status })
    .from(campaigns)
    .where(and(eq(campaigns.id, id), eq(campaigns.teamId, teamId), eq(campaigns.channel, "WHATSAPP"), eq(campaigns.isDeleted, false)))
    .limit(1);
  return c ?? null;
}

export async function pauseCampaignAction(campaignId: string): Promise<ActionResult> {
  const g = await requireWaAccess("manage");
  if ("error" in g) return g;
  const c = await ownedCampaign(g.ctx.teamId, campaignId);
  if (!c) return { error: "That campaign wasn't found." };
  if (c.status !== "SENDING" && c.status !== "SCHEDULED") return { error: "Only a running or scheduled campaign can be paused." };
  await getDb().update(campaigns).set({ status: "PAUSED", updatedAt: new Date() }).where(eq(campaigns.id, c.id));
  revalidatePath(CAMPAIGNS_PATH);
  return { success: true };
}

export async function resumeCampaignAction(campaignId: string): Promise<ActionResult> {
  const g = await requireWaAccess("manage");
  if ("error" in g) return g;
  const c = await ownedCampaign(g.ctx.teamId, campaignId);
  if (!c) return { error: "That campaign wasn't found." };
  if (c.status !== "PAUSED") return { error: "Only a paused campaign can be resumed." };
  await getDb()
    .update(campaigns)
    .set({
      status: "SENDING",
      startedAt: sql`coalesce(${campaigns.startedAt}, now())`,
      stats: sql`coalesce(${campaigns.stats}, '{}'::jsonb) - 'pauseReason'`,
      updatedAt: new Date(),
    })
    .where(eq(campaigns.id, c.id));
  after(() => processCampaigns({ campaignId: c.id }).then(() => undefined));
  revalidatePath(CAMPAIGNS_PATH);
  return { success: true };
}

export async function deleteCampaignAction(campaignId: string): Promise<ActionResult> {
  const g = await requireWaAccess("manage");
  if ("error" in g) return g;
  const c = await ownedCampaign(g.ctx.teamId, campaignId);
  if (!c) return { error: "That campaign wasn't found." };
  if (c.status === "SENDING") return { error: "Pause the campaign before deleting it." };
  await getDb()
    .update(campaigns)
    .set({ isDeleted: true, deletedAt: new Date(), updatedAt: new Date() })
    .where(eq(campaigns.id, c.id));
  // Anything still queued must never go out.
  await getDb().execute(sql`update campaign_recipients set status = 'skipped', error = 'Campaign deleted.' where campaign_id = ${c.id} and status = 'queued'`);
  revalidatePath(CAMPAIGNS_PATH);
  return { success: true };
}


/* ───────────────────────────── retry failed ───────────────────────────── */

/**
 * Put the messages that FAILED back in the queue (the "retry failed" button).
 * Safe against double-sending: a `failed` row is one Meta refused, so nothing was
 * delivered. Only failures that trying again can fix are retried - a number that
 * isn't on WhatsApp, a customer who opted out, a blocked number stay failed - and
 * `unknown` rows (no answer from Meta) are NEVER re-sent. The sender still checks
 * opt-outs and template approval right before each message.
 */
export async function retryFailedAction(campaignId: string): Promise<ActionResult<{ requeued: number }>> {
  const g = await requireWaAccess("manage");
  if ("error" in g) return g;
  const c = await ownedCampaign(g.ctx.teamId, campaignId);
  if (!c) return { error: "That campaign wasn't found." };
  if (c.status === "SCHEDULED") return { error: "This campaign hasn't started yet." };

  const codes = sql.join(RETRYABLE_ERROR_CODES.map((n) => sql`${String(n)}`), sql`, `);
  const rows = (await getDb().execute(sql`
    update campaign_recipients
       set status = 'queued', attempts = 0, next_attempt_at = null, locked_at = null, error = null, error_code = null
     where campaign_id = ${c.id} and status = 'failed'
       and (error_code is null or error_code in (${codes}))
    returning id
  `)) as unknown as unknown[];
  if (rows.length === 0) {
    return { error: "There is nothing to retry. Messages that failed for a lasting reason (for example a number that isn't on WhatsApp) can't be fixed by sending again." };
  }
  await getDb()
    .update(campaigns)
    .set({
      status: "SENDING",
      completedAt: null,
      stats: sql`coalesce(${campaigns.stats}, '{}'::jsonb) - 'pauseReason'`,
      updatedAt: new Date(),
    })
    .where(eq(campaigns.id, c.id));
  await refreshCampaignStats(c.id);
  after(() => processCampaigns({ campaignId: c.id }).then(() => undefined));
  revalidatePath(CAMPAIGNS_PATH);
  return { success: true, requeued: rows.length };
}

/* ───────────────────────────── export ───────────────────────────── */

const EXPORT_LIMIT = 100_000;

/** The full per-customer result of a campaign as a CSV (who received, read, clicked, failed and why). */
/** The form answers of a Flows campaign as a CSV: one row per submission, one column per question. */
export async function exportFlowAnswersCsvAction(
  campaignId: string,
): Promise<ActionResult<{ csv: string; filename: string; rows: number }>> {
  const g = await requireWaAccess("view");
  if ("error" in g) return g;
  const c = await ownedCampaign(g.ctx.teamId, campaignId);
  if (!c) return { error: "That campaign wasn't found." };
  const flow = await getFlowReport(g.ctx.teamId, c.id, EXPORT_LIMIT);
  if (!flow || flow.responses.length === 0) return { error: "No form answers to download yet." };

  const headers = ["name", "phone", "submitted_at", ...flow.columns.map((k) => k.label)];
  const csv = formatCsv(
    headers,
    flow.responses.map((r) => [r.name, `+${r.phone}`, r.receivedAt, ...flow.columns.map((k) => r.answers[k.key] ?? "")]),
    ["phone", "submitted_at"],
  );
  return { success: true, csv, filename: `campaign-${c.id.slice(0, 8)}-form-answers.csv`, rows: flow.responses.length };
}

export async function exportCampaignCsvAction(
  campaignId: string,
): Promise<ActionResult<{ csv: string; filename: string; rows: number }>> {
  const g = await requireWaAccess("view");
  if ("error" in g) return g;
  const c = await ownedCampaign(g.ctx.teamId, campaignId);
  if (!c) return { error: "That campaign wasn't found." };

  const rows = (await getDb().execute(sql`
    select ct.name, ct.email::text as email, ct.tags, r.to_address as phone, r.status, r.sent_at, r.delivered_at, r.read_at,
           r.click_count, r.clicked_at, r.replied_at, r.opted_out_at, r.error,
           (select string_agg(e.detail, ' | ' order by e.at) from wa_recipient_events e where e.recipient_id = r.id and e.kind = 'link') as links,
           (select string_agg(e.detail, ' | ' order by e.at) from wa_recipient_events e where e.recipient_id = r.id and e.kind = 'button') as buttons,
           (select string_agg(e.detail, ' | ' order by e.at) from wa_recipient_events e where e.recipient_id = r.id and e.kind = 'reply') as replies,
           (select string_agg(e.detail, ' | ' order by e.at) from wa_recipient_events e where e.recipient_id = r.id and e.kind = 'opted_out') as stop_text,
           (select string_agg(e.detail, ' | ' order by e.at) from wa_recipient_events e where e.recipient_id = r.id and e.kind = 'order') as carts,
           (select max(fr.received_at) from wa_flow_responses fr where fr.recipient_id = r.id) as form_at
      from campaign_recipients r left join contacts ct on ct.id = r.contact_id
     where r.campaign_id = ${c.id}
     order by r.created_at, r.id
     limit ${EXPORT_LIMIT}
  `)) as unknown as Record<string, unknown>[];
  const iso = (v: unknown) => (v ? new Date(v as string | Date).toISOString() : "");
  const headers = [
    "name", "phone", "email", "tags", "status", "sent_at", "delivered_at", "read_at",
    "link_clicks", "first_click_at", "links_opened", "buttons_tapped", "replied_at", "reply_text",
    "cart", "form_submitted_at", "unsubscribed_at", "unsubscribe_text", "reason",
  ];
  // "failed" is how the system stores it; "rejected" is what a person reading the file expects.
  const statusWord = (s: unknown) => (s === "failed" ? "rejected" : s);
  const csv = formatCsv(
    headers,
    rows.map((r) => [
      r.name, `+${r.phone}`, r.email, Array.isArray(r.tags) ? (r.tags as unknown[]).join(", ") : "", statusWord(r.status),
      iso(r.sent_at), iso(r.delivered_at), iso(r.read_at),
      r.click_count, iso(r.clicked_at), r.links, r.buttons, iso(r.replied_at), r.replies,
      r.carts, iso(r.form_at), iso(r.opted_out_at), r.stop_text, r.error,
    ]),
    ["phone", "sent_at", "delivered_at", "read_at", "first_click_at", "replied_at", "form_submitted_at", "unsubscribed_at"],
  );
  return { success: true, csv, filename: `campaign-${c.id.slice(0, 8)}-report.csv`, rows: rows.length };
}
