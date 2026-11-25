import "server-only";

import { sql } from "drizzle-orm";

import { getDb } from "@/lib/db";

import { readFlowForm } from "./flow-queries";
import { recordRecipientEvent } from "./recipient-events";
import { fieldKeys, parseFlowResponse, type FlowAnswer, type WaFlowForm } from "./flow-schema";

/**
 * Answers customers submit in a Flow opened from a campaign message.
 *
 * Meta delivers them as an inbound message of type `interactive` carrying an `nfm_reply` whose
 * `response_json` is a JSON string: our payload keys (one per question) plus `flow_token`. We send the
 * campaign recipient's id as the flow_token, so a submission is matched to the person it was sent to even
 * if they answer days later; without a usable token it falls back to the latest campaign message they
 * received. (The `nfm_reply` / `response_json` shape is Meta's documented Flow response format as I know
 * it, but the page describing it could not be re-read: check a first real submission.)
 */

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type Attributed = { campaignId: string; recipientId: string; contactId: string | null };

/** The Flow (Meta id and our own copy, if we built it) the campaign's template opens. */
async function flowForCampaign(teamId: string, campaignId: string): Promise<{ metaFlowId: string; flowId: string | null; form: WaFlowForm | null; name: string | null } | null> {
  const db = getDb();
  const [t] = (await db.execute(sql`
    select t.components from campaigns c join wa_templates t on t.id = c.wa_template_id
     where c.id = ${campaignId} and c.team_id = ${teamId} limit 1
  `)) as unknown as { components: unknown }[];
  const comps = Array.isArray(t?.components) ? (t!.components as Record<string, unknown>[]) : [];
  const buttons = comps.find((c) => String(c.type ?? "").toUpperCase() === "BUTTONS")?.buttons;
  const flowBtn = Array.isArray(buttons) ? (buttons as Record<string, unknown>[]).find((b) => String(b.type ?? "").toUpperCase() === "FLOW") : null;
  const metaFlowId = flowBtn?.flow_id != null ? String(flowBtn.flow_id) : null;
  if (!metaFlowId) return null;
  const [f] = (await db.execute(sql`
    select id, name, form from wa_flows where team_id = ${teamId} and meta_flow_id = ${metaFlowId} and is_deleted = false limit 1
  `)) as unknown as { id: string; name: string; form: unknown }[];
  return { metaFlowId, flowId: f?.id ?? null, form: f ? readFlowForm(f.form) : null, name: f?.name ?? null };
}

/** Save a submitted form. Returns the campaign it belongs to (if known), or null when nothing was stored. */
export async function recordFlowResponse(args: {
  teamId: string;
  fromDigits: string;
  messageId: string | null;
  responseJson: unknown;
  attributed: Attributed[];
}): Promise<{ campaignId: string | null; stored: boolean } | null> {
  const parsed = parseFlowResponse(args.responseJson, null);
  if (parsed.answers.length === 0) return null; // nothing was filled in / not a form we can read
  const db = getDb();

  let match: Attributed | null = null;
  if (parsed.flowToken && UUID_RE.test(parsed.flowToken)) {
    const [r] = (await db.execute(sql`
      select r.id as "recipientId", r.campaign_id as "campaignId", r.contact_id as "contactId"
        from campaign_recipients r join campaigns c on c.id = r.campaign_id
       where r.id = ${parsed.flowToken}::uuid and c.team_id = ${args.teamId} limit 1
    `)) as unknown as Attributed[];
    if (r) match = r;
  }
  if (!match) match = args.attributed[0] ?? null;

  const flow = match ? await flowForCampaign(args.teamId, match.campaignId) : null;
  // Keep the values as Meta sent them (a checkbox group is a list) so option ids can be turned back into text.
  let raw: Record<string, unknown> = {};
  try {
    const o = typeof args.responseJson === "string" ? JSON.parse(args.responseJson) : args.responseJson;
    if (o && typeof o === "object" && !Array.isArray(o)) raw = o as Record<string, unknown>;
  } catch {
    /* parsed.answers was non-empty, so this can't happen; keep empty */
  }
  const answers: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(raw)) if (k !== "flow_token") answers[k] = v;

  const inserted = (await db.execute(sql`
    insert into wa_flow_responses (team_id, campaign_id, recipient_id, contact_id, flow_id, from_address, wa_message_id, answers)
    values (${args.teamId}, ${match?.campaignId ?? null}, ${match?.recipientId ?? null}, ${match?.contactId ?? null},
            ${flow?.flowId ?? null}, ${args.fromDigits}, ${args.messageId}, ${JSON.stringify(answers)}::jsonb)
    on conflict (team_id, wa_message_id) where wa_message_id is not null do nothing
    returning id
  `)) as unknown as { id: string }[];
  if (match && inserted.length > 0) {
    await recordRecipientEvent({ teamId: args.teamId, campaignId: match.campaignId, recipientId: match.recipientId, kind: "form", detail: "Filled in and sent the form", sourceId: args.messageId });
  }
  return { campaignId: match?.campaignId ?? null, stored: inserted.length > 0 };
}

/* ───────────────────────────── for the campaign report ───────────────────────────── */

export type FlowReportData = {
  /** Our name for the form, or null when it was made in Meta. */
  flowName: string | null;
  submitted: number;
  /** Questions in order (columns). */
  columns: { key: string; label: string }[];
  responses: {
    id: string;
    name: string | null;
    phone: string;
    receivedAt: string;
    answers: Record<string, string>;
  }[];
  /** More answers exist than the page shows. */
  truncated: boolean;
};

export const FLOW_REPORT_LIMIT = 200;

/** null when the campaign's template doesn't open a Flow (and nothing was ever submitted). */
export async function getFlowReport(teamId: string, campaignId: string, limit: number = FLOW_REPORT_LIMIT): Promise<FlowReportData | null> {
  const flow = await flowForCampaign(teamId, campaignId);
  const db = getDb();
  const [{ n }] = (await db.execute(sql`
    select count(*)::int as n from wa_flow_responses where team_id = ${teamId} and campaign_id = ${campaignId}
  `)) as unknown as { n: number }[];
  if (!flow && n === 0) return null;

  const rows = (await db.execute(sql`
    select fr.id, fr.from_address as phone, fr.answers, fr.received_at as "receivedAt", ct.name
      from wa_flow_responses fr left join contacts ct on ct.id = fr.contact_id
     where fr.team_id = ${teamId} and fr.campaign_id = ${campaignId}
     order by fr.received_at desc, fr.id
     limit ${limit}
  `)) as unknown as { id: string; phone: string; answers: Record<string, unknown>; receivedAt: string | Date; name: string | null }[];

  // Columns: the form's questions when we built it, plus any other key that came back.
  const columns: { key: string; label: string }[] = [];
  const labelFor = (key: string): string => {
    if (!flow?.form) return key.replace(/_/g, " ");
    const probe = parseFlowResponse({ [key]: "" }, flow.form).answers[0];
    return probe?.label ?? key.replace(/_/g, " ");
  };
  const seen = new Set<string>();
  if (flow?.form) {
    // Question order = field order.
    for (const k of fieldKeys(flow.form.fields)) {
      seen.add(k);
      columns.push({ key: k, label: labelFor(k) });
    }
  }
  for (const r of rows) {
    for (const k of Object.keys(r.answers ?? {})) {
      if (!seen.has(k)) {
        seen.add(k);
        columns.push({ key: k, label: labelFor(k) });
      }
    }
  }

  // Show option titles instead of option ids, as the person wrote them.
  const readable = (a: Record<string, unknown>): Record<string, string> => {
    const out: Record<string, string> = {};
    const parsed = parseFlowResponse(a, flow?.form ?? null).answers as FlowAnswer[];
    for (const p of parsed) out[p.key] = p.value;
    return out;
  };

  return {
    flowName: flow?.name ?? null,
    submitted: n,
    columns,
    responses: rows.map((r) => ({
      id: String(r.id),
      name: r.name ?? null,
      phone: String(r.phone),
      receivedAt: new Date(r.receivedAt).toISOString(),
      answers: readable(r.answers ?? {}),
    })),
    truncated: n > rows.length,
  };
}
