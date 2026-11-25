import "server-only";

import { and, desc, eq, isNull, sql } from "drizzle-orm";

import { getDb } from "@/lib/db";
import { campaigns, waTemplates } from "@/lib/db/schema";

import type { FunnelCounts } from "./engine";
import { getFlowReport, type FlowReportData } from "./flow-responses";
import { getFunnelCounts } from "./sender";

export const RECIPIENTS_PAGE_SIZE = 50;

export type CampaignListRow = {
  id: string;
  name: string;
  status: string;
  templateName: string | null;
  scheduledAt: string | null;
  startedAt: string | null;
  createdAt: string;
  timezone: string | null;
  stats: Record<string, number | string | undefined>;
};

/** WhatsApp campaigns for the list page; numbers come from the mirrored stats column. */
export async function getWaCampaigns(teamId: string): Promise<CampaignListRow[]> {
  const rows = await getDb()
    .select({
      id: campaigns.id,
      name: campaigns.name,
      status: campaigns.status,
      stats: campaigns.stats,
      scheduledAt: campaigns.scheduledAt,
      startedAt: campaigns.startedAt,
      createdAt: campaigns.createdAt,
      timezone: campaigns.timezone,
      templateName: waTemplates.name,
    })
    .from(campaigns)
    .leftJoin(waTemplates, eq(waTemplates.id, campaigns.waTemplateId))
    .where(and(eq(campaigns.teamId, teamId), eq(campaigns.channel, "WHATSAPP"), eq(campaigns.isDeleted, false), isNull(campaigns.automationId)))
    .orderBy(desc(campaigns.createdAt))
    .limit(200);
  return rows.map((r) => ({
    id: r.id,
    name: r.name,
    status: r.status,
    templateName: r.templateName,
    scheduledAt: r.scheduledAt?.toISOString() ?? null,
    startedAt: r.startedAt?.toISOString() ?? null,
    createdAt: r.createdAt.toISOString(),
    timezone: r.timezone,
    stats: (r.stats ?? {}) as CampaignListRow["stats"],
  }));
}

export type RecipientEvent = { kind: "reply" | "button" | "link" | "opted_out" | "form" | string; detail: string | null; at: string };

export type RecipientRow = {
  id: string;
  name: string | null;
  email: string | null;
  tags: string[];
  phone: string;
  status: string;
  error: string | null;
  sentAt: string | null;
  deliveredAt: string | null;
  readAt: string | null;
  repliedAt: string | null;
  clickCount: number;
  clickedAt: string | null;
  optedOutAt: string | null;
  /** When they submitted the form (Flows campaigns), else null. */
  submittedAt: string | null;
  /** What they did with the message, oldest first: replies, taps, links, unsubscribe, form. */
  events: RecipientEvent[];
};

export type CampaignReportData = {
  campaign: {
    id: string;
    name: string;
    status: string;
    templateName: string | null;
    scheduledAt: string | null;
    startedAt: string | null;
    completedAt: string | null;
    timezone: string | null;
    pauseReason: string | null;
    trackedLinks: Record<string, string>;
  };
  counts: FunnelCounts;
  linkClicks: number;
  failures: { reason: string; code: string | null; count: number }[];
  /** Form answers (Flows campaigns), else null. */
  flow: FlowReportData | null;
  recipients: RecipientRow[];
  recipientTotal: number;
  page: number;
  pages: number;
  statusFilter: string;
};

/** Everything the report page shows. Team-scoped: another business's id returns null. */
export async function getCampaignReport(
  teamId: string,
  campaignId: string,
  opts: { status?: string; page?: number },
): Promise<CampaignReportData | null> {
  const db = getDb();
  const [c] = await db
    .select({
      id: campaigns.id,
      name: campaigns.name,
      status: campaigns.status,
      stats: campaigns.stats,
      scheduledAt: campaigns.scheduledAt,
      startedAt: campaigns.startedAt,
      completedAt: campaigns.completedAt,
      timezone: campaigns.timezone,
      linkTargets: campaigns.linkTargets,
      templateName: waTemplates.name,
    })
    .from(campaigns)
    .leftJoin(waTemplates, eq(waTemplates.id, campaigns.waTemplateId))
    .where(
      and(
        eq(campaigns.id, campaignId),
        eq(campaigns.teamId, teamId),
        eq(campaigns.channel, "WHATSAPP"),
        eq(campaigns.isDeleted, false),
      ),
    )
    .limit(1);
  if (!c) return null;

  const filter = ["sent", "delivered", "read", "failed", "skipped", "queued", "unknown", "clicked", "replied", "optedout", "submitted", "notdelivered"].includes(opts.status ?? "")
    ? (opts.status as string)
    : "all";
  const page = Math.max(1, opts.page ?? 1);
  const cond =
    filter === "all" ? sql`true`
    : filter === "clicked" ? sql`r.clicked_at is not null`
    : filter === "replied" ? sql`r.replied_at is not null`
    : filter === "optedout" ? sql`r.opted_out_at is not null`
    : filter === "notdelivered" ? sql`r.status in ('failed','unknown','sent')`
    : filter === "submitted" ? sql`exists (select 1 from wa_flow_responses fr where fr.recipient_id = r.id)`
    : filter === "sent" ? sql`r.status in ('sent','delivered','read')`
    : filter === "delivered" ? sql`r.status in ('delivered','read')`
    : sql`r.status = ${filter}`;

  const [counts, failureRows, recipientRows, totalRows, clickRow, flow] = await Promise.all([
    getFunnelCounts(campaignId),
    db.execute(sql`
      select coalesce(error, 'Unknown reason') as reason, error_code as code, count(*)::int as count
        from campaign_recipients
       where campaign_id = ${campaignId} and status in ('failed','unknown','skipped')
       group by 1, 2 order by count(*) desc limit 12
    `) as unknown as Promise<{ reason: string; code: string | null; count: number }[]>,
    db.execute(sql`
      select r.id, ct.name, ct.email::text as email, ct.tags, r.to_address as phone, r.status, r.error,
             r.sent_at as "sentAt", r.delivered_at as "deliveredAt", r.read_at as "readAt",
             r.replied_at as "repliedAt", r.click_count as "clickCount", r.clicked_at as "clickedAt",
             r.opted_out_at as "optedOutAt",
             (select max(fr.received_at) from wa_flow_responses fr where fr.recipient_id = r.id) as "submittedAt"
        from campaign_recipients r left join contacts ct on ct.id = r.contact_id
       where r.campaign_id = ${campaignId} and ${cond}
       order by r.created_at, r.id
       limit ${RECIPIENTS_PAGE_SIZE} offset ${(page - 1) * RECIPIENTS_PAGE_SIZE}
    `) as unknown as Promise<Record<string, unknown>[]>,
    db.execute(sql`select count(*)::int as n from campaign_recipients r where r.campaign_id = ${campaignId} and ${cond}`) as unknown as Promise<{ n: number }[]>,
    db.execute(sql`select coalesce(sum(click_count), 0)::int as n from campaign_recipients where campaign_id = ${campaignId}`) as unknown as Promise<{ n: number }[]>,
    getFlowReport(teamId, campaignId),
  ]);

  const iso = (v: unknown) => (v ? new Date(v as string | Date).toISOString() : null);
  const total = totalRows[0]?.n ?? 0;

  // What each customer on this page did with the message.
  const ids = recipientRows.map((r) => String(r.id));
  const eventRows = ids.length
    ? ((await db.execute(sql`
        select recipient_id as "recipientId", kind, detail, at
          from wa_recipient_events
         where recipient_id in (${sql.join(ids.map((i) => sql`${i}::uuid`), sql`, `)})
         order by at, id
      `)) as unknown as { recipientId: string; kind: string; detail: string | null; at: string | Date }[])
    : [];
  const eventsBy = new Map<string, RecipientEvent[]>();
  for (const e of eventRows) {
    const list = eventsBy.get(String(e.recipientId)) ?? [];
    list.push({ kind: e.kind, detail: e.detail, at: new Date(e.at).toISOString() });
    eventsBy.set(String(e.recipientId), list);
  }
  const stats = (c.stats ?? {}) as Record<string, unknown>;

  return {
    campaign: {
      id: c.id,
      name: c.name,
      status: c.status,
      templateName: c.templateName,
      scheduledAt: c.scheduledAt?.toISOString() ?? null,
      startedAt: c.startedAt?.toISOString() ?? null,
      completedAt: c.completedAt?.toISOString() ?? null,
      timezone: c.timezone,
      pauseReason: typeof stats.pauseReason === "string" ? stats.pauseReason : null,
      trackedLinks: (c.linkTargets ?? {}) as Record<string, string>,
    },
    counts,
    linkClicks: clickRow[0]?.n ?? 0,
    flow,
    failures: failureRows,
    recipients: recipientRows.map((r) => ({
      id: String(r.id),
      name: (r.name as string | null) ?? null,
      email: (r.email as string | null) ?? null,
      tags: Array.isArray(r.tags) ? (r.tags as unknown[]).map(String) : [],
      phone: String(r.phone),
      status: String(r.status),
      error: (r.error as string | null) ?? null,
      sentAt: iso(r.sentAt),
      deliveredAt: iso(r.deliveredAt),
      readAt: iso(r.readAt),
      repliedAt: iso(r.repliedAt),
      clickCount: Number(r.clickCount ?? 0),
      clickedAt: iso(r.clickedAt),
      optedOutAt: iso(r.optedOutAt),
      submittedAt: iso(r.submittedAt),
      events: eventsBy.get(String(r.id)) ?? [],
    })),
    recipientTotal: total,
    page,
    pages: Math.max(1, Math.ceil(total / RECIPIENTS_PAGE_SIZE)),
    statusFilter: filter,
  };
}
