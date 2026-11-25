import type { ComponentType } from "react";
import type { ReactNode } from "react";
import Link from "next/link";
import {
  and,
  count,
  desc,
  eq,
  gte,
  inArray,
  isNotNull,
  lt,
  notInArray,
  or,
  sql,
} from "drizzle-orm";
import {
  Angry,
  ArrowUp,
  Bell,
  BellRing,
  BarChart3,
  CalendarCheck,
  CalendarClock,
  CalendarX,
  Clock,
  Cpu,
  CreditCard,
  LayoutDashboard,
  Lightbulb,
  MessageCircle,
  MessageSquare,
  Megaphone,
  PlugZap,
  Sparkles,
  Star,
  Ticket,
  Users,
  Zap,
} from "lucide-react";

type IconComponent = ComponentType<{
  size?: number | string;
  className?: string;
  style?: React.CSSProperties;
  fill?: string;
}>;

import { getDb, isDbConfigured } from "@/lib/db";
import {
  alerts,
  chatbotScripts,
  conversations,
  messages,
  reviews,
  teams,
  tickets,
  userProfile,
  userTeamAssignments,
} from "@/lib/db/schema";
import { getIntegrationsStatus } from "@/lib/integrations/queries";
import { getCsatReport } from "@/lib/reports/queries";
import { resolveActiveContext } from "@/lib/dashboard/active-team";
import { getAccountUsage } from "@/lib/plans/usage";
import { DashboardDateRange } from "@/components/dashboard/dashboard-date-range";
import { resolveDashboardRange } from "@/lib/dashboard/date-range";
import { requireRoutePermission } from "@/lib/access/route-guard";

function timeAgo(date: Date | null): string {
  if (!date) return "";
  const diff = Date.now() - new Date(date).getTime();
  const m = Math.round(diff / 60000);
  if (m < 1) return "now";
  if (m < 60) return `${m}m`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h}h`;
  return `${Math.round(h / 24)}d`;
}

const ALERT_ICONS: Record<
  string,
  { Icon: IconComponent; bg: string; fg: string }
> = {
  TICKET_RAISED: { Icon: Ticket, bg: "rgba(249,115,22,0.14)", fg: "#F97316" },
  HUMAN_REQUESTED: {
    Icon: MessageSquare,
    bg: "rgba(234,179,8,0.14)",
    fg: "#EAB308",
  },
  ANGRY_CUSTOMER: {
    Icon: Angry,
    bg: "rgba(239,68,68,0.14)",
    fg: "#EF4444",
  },
  SLA_BREACH: { Icon: Clock, bg: "rgba(239,68,68,0.14)", fg: "#EF4444" },
  NEW_REVIEW: { Icon: Star, bg: "rgba(245,158,11,0.14)", fg: "#F59E0B" },
  OTHER: { Icon: Bell, bg: "rgba(99,102,241,0.14)", fg: "#6366F1" },
  BOOKING_CONFIRMED: { Icon: CalendarCheck, bg: "rgba(34,197,94,0.14)", fg: "#22C55E" },
  BOOKING_RESCHEDULED: { Icon: CalendarClock, bg: "rgba(59,130,246,0.14)", fg: "#3B82F6" },
  BOOKING_CANCELLED: { Icon: CalendarX, bg: "rgba(239,68,68,0.14)", fg: "#EF4444" },
};

function alertVisual(type: string | null) {
  const key = (type ?? "").toUpperCase();
  return (
    ALERT_ICONS[key] ?? {
      Icon: Bell,
      bg: "rgba(99,102,241,0.14)",
      fg: "#6366F1",
    }
  );
}

/** Seconds → "45s" / "3m" / "1.5h" / "2d" for the Avg Response KPI. */
function formatDuration(seconds: number): string {
  if (seconds < 60) return `${Math.round(seconds)}s`;
  const minutes = seconds / 60;
  if (minutes < 60) return `${Math.round(minutes)}m`;
  const hours = minutes / 60;
  if (hours < 24) return `${Number(hours.toFixed(1))}h`;
  return `${Number((hours / 24).toFixed(1))}d`;
}

/** First row's numeric column from a raw `db.execute` result, or null. */
function firstNumber(rows: unknown, key: string): number | null {
  const list = Array.isArray(rows)
    ? rows
    : ((rows as { rows?: unknown[] } | null)?.rows ?? []);
  const raw = (list[0] as Record<string, unknown> | undefined)?.[key];
  if (raw === null || raw === undefined) return null;
  const value = Number(raw);
  return Number.isFinite(value) ? value : null;
}

// Message senders on the customer's side vs. replies (AI or human agent).
const INBOUND_SENDERS = ["user", "visitor", "contact"];
const REPLY_SENDERS = ["bot", "agent"];

const PLAN_NAMES: Record<string, string> = {
  free: "Free Plan",
  starter: "Starter Plan",
  growth: "Growth Plan",
  scale: "Scale Plan",
  enterprise: "Enterprise Plan",
};

const PLAN_TIER_LABELS: Record<string, string> = {
  free: "Free",
  starter: "Starter",
  growth: "Growth",
  scale: "Scale",
  enterprise: "Enterprise",
};

export default async function DashboardHomePage({
  searchParams,
}: {
  searchParams: Promise<{ range?: string; from?: string; to?: string }>;
}) {
  await requireRoutePermission("/dashboard");

  const { range: rangeParam, from, to } = await searchParams;
  const resolved = resolveDashboardRange(rangeParam, from, to);
  const periodStart = resolved.start;
  const periodEnd = resolved.end;
  const periodLabel = resolved.label;

  const ctx = await resolveActiveContext();

  if (!ctx || !isDbConfigured()) {
    return (
      <div className="flex h-full flex-col overflow-hidden">
        <div className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-b border-border px-4 pb-3.5 pt-5 sm:px-7">
          <div>
            <div className="flex items-center gap-2.5 font-display text-[22px] font-extrabold text-content-primary">
              <LayoutDashboard size={22} style={{ color: "var(--accent)" }} />{" "}
              Dashboard
            </div>
            <div className="mt-[3px] text-[13px] text-content-muted">
              Set up your business to see your overview here.
            </div>
          </div>
        </div>
      </div>
    );
  }

  const db = getDb();
  const { teamId, orgId } = ctx;

  /**
   * Who counts as an agent for the team in view — the predicate behind the
   * "Agents Online" KPI. Built once so the numerator and the denominator
   * cannot drift apart; the numerator adds the availability flag on top.
   *
   * The tenant filter is the load-bearing part. `user_level = 'ORG'` means
   * "serves every team IN THEIR OWN ORG" — without pinning org_id it matches
   * ORG-level agents in every other tenant too, which inflates both counts and
   * gives an org with no agents at all a non-zero roster. Mirrors the roster
   * query in lib/live-agents/queries.ts, which is the canonical shape.
   */
  const agentsForThisTeam = db
    .select({ id: userTeamAssignments.userId })
    .from(userTeamAssignments)
    .where(
      and(
        eq(userTeamAssignments.teamId, teamId),
        eq(userTeamAssignments.isAgent, true),
      ),
    );
  const isTeamAgent = and(
    isNotNull(userProfile.agentRole),
    eq(userProfile.isActive, true),
    // No org in context (never in normal use) → fall back to the enrolment
    // branch alone rather than counting every tenant's ORG-level agents.
    orgId ? eq(userProfile.orgId, orgId) : undefined,
    orgId
      ? or(
          eq(userProfile.userLevel, "ORG"),
          inArray(userProfile.id, agentsForThisTeam),
        )
      : inArray(userProfile.id, agentsForThisTeam),
  );

  // Every metric is best-effort: a single failing query (e.g. a not-yet-migrated
  // column on one table) must never take the whole dashboard down with a 500.
  // Each query falls back to a safe default and the page still renders.
  const safe = <T,>(p: PromiseLike<T>, fallback: T): Promise<T> =>
    Promise.resolve(p).then(
      (v) => v,
      (e) => {
        console.error("[dashboard] metric query failed", e);
        return fallback;
      },
    );

  // Window condition on a timestamp column for the selected period.
  const inPeriod = (column: Parameters<typeof gte>[0]) =>
    and(gte(column, periodStart), periodEnd ? lt(column, periodEnd) : undefined);
  // Raw-SQL window on `col` (ISO strings: this driver rejects Date params).
  const inPeriodSql = (col: ReturnType<typeof sql.raw>) =>
    periodEnd
      ? sql`${col} >= ${periodStart.toISOString()}::timestamptz AND ${col} < ${periodEnd.toISOString()}::timestamptz`
      : sql`${col} >= ${periodStart.toISOString()}::timestamptz`;

  const [
    ticketStatusRows,
    activeChatsRow,
    alertCountRows,
    ratingRows,
    repliedReviewsRow,
    pendingReviewsRow,
    totalAgentsRow,
    onlineAgentsRow,
    recentAlerts,
    usage,
    integrations,
    widgetRows,
    businessCountRow,
    csat,
    aiRepliesRow,
    escalatedRow,
    resolvedRows,
    avgResponseRows,
  ] = await Promise.all([
    // Tickets created inside the selected window, grouped by status. Feeds
    // both the Open Tickets KPI and the Tickets Status card, so the two agree.
    safe(
      db
        .select({ status: tickets.status, c: count() })
        .from(tickets)
        .where(
          and(
            eq(tickets.teamId, teamId),
            eq(tickets.isDeleted, false),
            gte(tickets.createdAt, periodStart),
            periodEnd ? lt(tickets.createdAt, periodEnd) : undefined,
          ),
        )
        .groupBy(tickets.status),
      [] as { status: string | null; c: number }[],
    ),
    safe(
      db
        .select({ c: count() })
        .from(conversations)
        .where(
          and(
            eq(conversations.teamId, teamId),
            // Match the inbox: snoozed (idle, not yet auto-resolved) still counts.
            inArray(conversations.status, ["open", "snoozed"]),
          ),
        ),
      [{ c: 0 }],
    ),
    // Alerts raised in the period (the same set Recent Alerts lists), split
    // by read state.
    safe(
      db
        .select({ isRead: alerts.isRead, c: count() })
        .from(alerts)
        .where(and(eq(alerts.teamId, teamId), inPeriod(alerts.createdAt)))
        .groupBy(alerts.isRead),
      [] as { isRead: boolean; c: number }[],
    ),
    safe(
      db
        .select({ rating: reviews.rating, c: count() })
        .from(reviews)
        .where(
          and(
            eq(reviews.teamId, teamId),
            eq(reviews.isDeleted, false),
            gte(reviews.createdAt, periodStart),
            periodEnd ? lt(reviews.createdAt, periodEnd) : undefined,
          ),
        )
        .groupBy(reviews.rating),
      [] as { rating: number | null; c: number }[],
    ),
    safe(
      db
        .select({ c: count() })
        .from(reviews)
        .where(
          and(
            eq(reviews.teamId, teamId),
            eq(reviews.isDeleted, false),
            eq(reviews.isReplied, true),
            gte(reviews.createdAt, periodStart),
            periodEnd ? lt(reviews.createdAt, periodEnd) : undefined,
          ),
        ),
      [{ c: 0 }],
    ),
    // Reviews still waiting for a reply: not replied, and no reply approved
    // or posted yet.
    safe(
      db
        .select({ c: count() })
        .from(reviews)
        .where(
          and(
            eq(reviews.teamId, teamId),
            eq(reviews.isDeleted, false),
            eq(reviews.isReplied, false),
            notInArray(reviews.replyStatus, ["APPROVED", "POSTED"]),
            inPeriod(reviews.createdAt),
          ),
        ),
      [{ c: 0 }],
    ),
    // Denominator: every agent who serves this team.
    safe(
      db.select({ c: count() }).from(userProfile).where(isTeamAgent),
      [{ c: 0 }],
    ),
    // Numerator: those of them declaring themselves available right now.
    safe(
      db
        .select({ c: count() })
        .from(userProfile)
        .where(
          and(
            isTeamAgent,
            eq(userProfile.agentAvailabilityStatus, "AVAILABLE"),
          ),
        ),
      [{ c: 0 }],
    ),
    safe(
      db
        .select()
        .from(alerts)
        .where(
          and(
            eq(alerts.teamId, teamId),
            gte(alerts.createdAt, periodStart),
            periodEnd ? lt(alerts.createdAt, periodEnd) : undefined,
          ),
        )
        .orderBy(desc(alerts.createdAt))
        .limit(4),
      [] as (typeof alerts.$inferSelect)[],
    ),
    safe(
      orgId ? getAccountUsage(orgId) : Promise.resolve(null),
      null,
    ),
    // Channel connections — the same source as Settings → Integrations.
    safe(getIntegrationsStatus(), null),
    // Website chat widgets for this business.
    safe(
      db
        .select({
          isActive: chatbotScripts.isActive,
          adminBlocked: chatbotScripts.adminBlocked,
        })
        .from(chatbotScripts)
        .where(eq(chatbotScripts.teamId, teamId)),
      [] as { isActive: boolean; adminBlocked: boolean }[],
    ),
    safe(
      orgId
        ? db
            .select({ c: count() })
            .from(teams)
            .where(and(eq(teams.orgId, orgId), eq(teams.isDeleted, false)))
        : Promise.resolve([{ c: 1 }]),
      [{ c: 1 }],
    ),
    safe(getCsatReport(teamId, { start: periodStart, end: periodEnd }), null),
    // AI replies sent in the period.
    safe(
      db
        .select({ c: count() })
        .from(messages)
        .innerJoin(conversations, eq(conversations.id, messages.conversationId))
        .where(
          and(
            eq(conversations.teamId, teamId),
            eq(messages.senderType, "bot"),
            eq(messages.isInternal, false),
            inPeriod(messages.createdAt),
          ),
        ),
      [{ c: 0 }],
    ),
    // Conversations handed to a human in the period.
    safe(
      db
        .select({ c: count() })
        .from(conversations)
        .where(
          and(
            eq(conversations.teamId, teamId),
            inPeriod(conversations.escalatedAt),
          ),
        ),
      [{ c: 0 }],
    ),
    // Conversations resolved in the period, and how many of those the AI
    // closed on its own (a worker-driven resolve on a chat no agent ever
    // owned).
    safe(
      db.execute(sql`
        SELECT
          COUNT(DISTINCT e.conversation_id)::int AS total,
          COUNT(DISTINCT e.conversation_id) FILTER (
            WHERE e.source <> 'dashboard'
              AND NOT EXISTS (
                SELECT 1 FROM conversation_agents ca
                WHERE ca.conversation_id = e.conversation_id
              )
          )::int AS auto
        FROM conversation_status_events e
        JOIN conversations c ON c.id = e.conversation_id
        WHERE c.team_id = ${teamId}
          AND e.status = 'resolved'
          AND ${inPeriodSql(sql.raw("e.created_at"))}
      `),
      null as unknown,
    ),
    // Average first-reply time: from the customer's first message to the
    // first reply (AI or agent) after it, over conversations started in the
    // period.
    safe(
      db.execute(sql`
        SELECT AVG(EXTRACT(EPOCH FROM (r.first_reply - f.first_in)))::float8 AS avg_seconds
        FROM (
          SELECT c.id, (
            SELECT MIN(m.created_at) FROM messages m
            WHERE m.conversation_id = c.id
              AND m.is_internal = false
              AND m.sender_type IN (${sql.join(INBOUND_SENDERS.map((v) => sql`${v}`), sql`, `)})
          ) AS first_in
          FROM conversations c
          WHERE c.team_id = ${teamId}
            AND ${inPeriodSql(sql.raw("c.created_at"))}
        ) f
        CROSS JOIN LATERAL (
          SELECT MIN(m.created_at) AS first_reply FROM messages m
          WHERE m.conversation_id = f.id
            AND m.is_internal = false
            AND m.sender_type IN (${sql.join(REPLY_SENDERS.map((v) => sql`${v}`), sql`, `)})
            AND m.created_at >= f.first_in
        ) r
        WHERE f.first_in IS NOT NULL AND r.first_reply IS NOT NULL
      `),
      null as unknown,
    ),
  ]);

  const periodStatusCount = (statuses: string[]) =>
    ticketStatusRows
      .filter((r) => statuses.includes(r.status ?? ""))
      .reduce((sum, r) => sum + r.c, 0);
  const periodOpenTickets = periodStatusCount(["OPEN"]);
  const periodPendingTickets = periodStatusCount(["PENDING"]);
  const periodClosedTickets = periodStatusCount(["RESOLVED", "CLOSED"]);
  const activeChats = activeChatsRow[0]?.c ?? 0;
  const periodAlerts = alertCountRows.reduce((sum, r) => sum + r.c, 0);
  const unreadAlerts = alertCountRows
    .filter((r) => !r.isRead)
    .reduce((sum, r) => sum + r.c, 0);
  const totalAgents = totalAgentsRow[0]?.c ?? 0;
  const onlineAgents = onlineAgentsRow[0]?.c ?? 0;

  const ratingDist: Record<number, number> = { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 };
  let reviewTotal = 0;
  let ratingSum = 0;
  for (const r of ratingRows) {
    const rt = r.rating ?? 0;
    if (rt >= 1 && rt <= 5) {
      ratingDist[rt] = r.c;
      reviewTotal += r.c;
      ratingSum += rt * r.c;
    }
  }
  const avgRating = reviewTotal ? (ratingSum / reviewTotal).toFixed(1) : "—";
  const repliedReviews = repliedReviewsRow[0]?.c ?? 0;
  const replyRate =
    reviewTotal > 0
      ? `${Math.round((repliedReviews / reviewTotal) * 100)}%`
      : "—";
  const reviewsPending = pendingReviewsRow[0]?.c ?? 0;
  const maxRating = Math.max(1, ...Object.values(ratingDist));
  const ticketsCreated =
    periodOpenTickets + periodPendingTickets + periodClosedTickets;
  const ticketDenom = Math.max(1, ticketsCreated);

  const planId = usage?.planId ?? "free";
  // Custom-pricing (Enterprise-tier) plans use per-tenant ids that aren't in
  // the label maps, so fall back to the Enterprise label rather than "Free".
  const planFallbackName = usage?.isCustomPricing ? "Enterprise Plan" : "Free Plan";
  const planFallbackTier = usage?.isCustomPricing ? "Enterprise" : "Free";
  const planName = PLAN_NAMES[planId] ?? planFallbackName;
  const planTier = PLAN_TIER_LABELS[planId] ?? planFallbackTier;
  const creditsUsed = usage?.creditsUsed ?? 0;
  const creditsTotal = usage?.creditsTotal ?? 0;
  const creditsPct =
    creditsTotal > 0
      ? Math.min(100, Math.round((creditsUsed / creditsTotal) * 100))
      : 0;
  // Plan limits come DB-resolved via getAccountUsage (plan_permissions).
  const maxBusinesses = usage?.maxBusinesses ?? 1;
  const businessCount = businessCountRow[0]?.c ?? 1;
  const businessLabel =
    maxBusinesses < 0
      ? `${businessCount} / ∞`
      : `${businessCount} / ${maxBusinesses}`;
  const businessPct =
    maxBusinesses < 0
      ? 5
      : Math.min(100, Math.round((businessCount / Math.max(1, maxBusinesses)) * 100));

  const avgResponseSeconds = firstNumber(avgResponseRows, "avg_seconds");
  const resolvedTotal = firstNumber(resolvedRows, "total") ?? 0;
  const autoResolved = firstNumber(resolvedRows, "auto") ?? 0;
  const aiReplies = aiRepliesRow[0]?.c ?? 0;
  const escalated = escalatedRow[0]?.c ?? 0;

  // KPI strip (6 cards)
  type Kpi = {
    label: string;
    Icon: IconComponent;
    iconColor: string;
    iconSize: number;
    href: string | null;
    value: ReactNode;
    sub: ReactNode;
  };

  const kpis: Kpi[] = [
    {
      label: "Open Tickets",
      Icon: Ticket,
      iconColor: "#F97316",
      iconSize: 13,
      href: "/dashboard/tickets",
      value: String(periodOpenTickets),
      sub: `still open · created ${periodLabel}`,
    },
    {
      label: "Active Chats",
      Icon: MessageCircle,
      iconColor: "#3B82F6",
      iconSize: 13,
      href: "/dashboard/conversations/all",
      value: String(activeChats),
      sub: "open right now",
    },
    {
      label: "Agents Online",
      Icon: Users,
      iconColor: "#22C55E",
      iconSize: 13,
      href: "/dashboard/settings/live-agents",
      value: String(onlineAgents),
      sub: `of ${totalAgents} agents online`,
    },
    {
      label: "Reviews Pending",
      Icon: Star,
      iconColor: "#F59E0B",
      iconSize: 13,
      href: "/dashboard/reviews",
      value: String(reviewsPending),
      sub: (
        <>
          avg rating{" "}
          <strong style={{ color: "var(--text-primary)" }}>{avgRating}</strong>
        </>
      ),
    },
    {
      label: "Alerts",
      Icon: Bell,
      iconColor: "#EF4444",
      iconSize: 13,
      href: "/dashboard/alerts",
      value: String(periodAlerts),
      sub: `${unreadAlerts} unread · ${periodLabel}`,
    },
    {
      label: "Avg Response",
      Icon: Clock,
      iconColor: "#22C55E",
      iconSize: 13,
      href: "/dashboard/reports/conversations",
      value:
        avgResponseSeconds === null ? "—" : formatDuration(avgResponseSeconds),
      sub:
        avgResponseSeconds === null
          ? `no replies ${periodLabel}`
          : `first reply · ${periodLabel}`,
    },
    {
      label: "AI Credits",
      Icon: Cpu,
      iconColor: "var(--accent)",
      iconSize: 13,
      href: null,
      value:
        creditsTotal > 0 ? (
          <>
            {creditsUsed.toLocaleString()}
            <span style={{ fontSize: "14px", color: "var(--text-muted)" }}>
              /{creditsTotal.toLocaleString()}
            </span>
          </>
        ) : (
          String(creditsUsed)
        ),
      sub: creditsTotal > 0 ? `${creditsPct}% used this month` : "this month",
    },
  ];

  const ticketRows = [
    { label: "Open", value: periodOpenTickets, color: "#3B82F6" },
    { label: "Pending", value: periodPendingTickets, color: "#F59E0B" },
    { label: "Closed", value: periodClosedTickets, color: "#22C55E" },
  ];

  // Channels — live state from the same sources as Settings → Integrations
  // (channel_connections, the WhatsApp onboarding link, SMTP) and the
  // business's chat widgets.
  const CONNECTED = { dot: "#22C55E", status: "Connected" };
  const NOT_CONNECTED = { dot: "#9CA3AF", status: "Not connected" };
  const chatChannel = (key: string) => {
    const row = integrations?.channels[key];
    if (row?.authError) return { dot: "#EF4444", status: "Reconnect needed" };
    return row?.isActive ? CONNECTED : NOT_CONNECTED;
  };
  const websiteStatus = widgetRows.some((w) => w.isActive && !w.adminBlocked)
    ? { dot: "#22C55E", status: "Active" }
    : widgetRows.some((w) => w.adminBlocked)
      ? { dot: "#EF4444", status: "Blocked" }
      : widgetRows.length > 0
        ? { dot: "#9CA3AF", status: "Turned off" }
        : { dot: "#EAB308", status: "Setup needed" };
  const channels = [
    { name: "Website Chat", ...websiteStatus },
    { name: "WhatsApp", ...chatChannel("whatsapp") },
    { name: "Instagram", ...chatChannel("instagram") },
    { name: "Facebook Messenger", ...chatChannel("facebook") },
    {
      name: "Email",
      ...(integrations?.smtpConfigured ? CONNECTED : NOT_CONNECTED),
    },
  ];

  const ratingColors: Record<number, string> = {
    5: "#22C55E",
    4: "#84CC16",
    3: "#F59E0B",
    2: "#F97316",
    1: "#EF4444",
  };

  // AI Performance for the selected period.
  const aiStats = [
    {
      value:
        resolvedTotal > 0
          ? `${Math.round((autoResolved / resolvedTotal) * 100)}%`
          : "—",
      label: "Auto-resolved",
      color: "var(--accent)",
    },
    {
      value: csat && csat.total > 0 ? `${csat.average.toFixed(1)} / 5` : "—",
      label: "CSAT score",
      color: "#22C55E",
    },
    { value: String(aiReplies), label: "AI Replies sent", color: "#F59E0B" },
    { value: String(escalated), label: "Escalated to human", color: "#3B82F6" },
  ];
  const aiTip =
    aiReplies === 0
      ? `No AI replies ${periodLabel}. Make sure your chat channels are connected and the AI is switched on.`
      : resolvedTotal > 0
        ? `The AI sent ${aiReplies} replies and resolved ${autoResolved} of ${resolvedTotal} conversations on its own ${periodLabel}.`
        : `The AI sent ${aiReplies} replies ${periodLabel}.`;

  const quickActions: { Icon: IconComponent; label: string; href: string }[] = [
    {
      Icon: MessageSquare,
      label: "Conversations",
      href: "/dashboard/conversations/all",
    },
    { Icon: Ticket, label: "Tickets", href: "/dashboard/tickets" },
    { Icon: Star, label: "Reviews", href: "/dashboard/reviews" },
    { Icon: Users, label: "Contacts", href: "/dashboard/contacts" },
    { Icon: Megaphone, label: "Campaigns", href: "/dashboard/marketing" },
    { Icon: BarChart3, label: "Reports", href: "/dashboard/reports" },
  ];

  return (
    <div className="flex h-full flex-col overflow-hidden">
      {/* Header */}
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-b border-border px-4 pb-3.5 pt-5 sm:px-7">
        <div>
          <div className="flex items-center gap-2.5 font-display text-[22px] font-extrabold text-content-primary">
            <LayoutDashboard size={22} style={{ color: "var(--accent)" }} />{" "}
            Dashboard
          </div>
          <div className="mt-[3px] text-[13px] text-content-muted">
            Here&apos;s what&apos;s happening across your business.
          </div>
        </div>
        <DashboardDateRange
          value={resolved.key}
          from={resolved.from}
          to={resolved.to}
        />
      </div>

      <div className="flex-1 overflow-y-auto px-4 pb-14 pt-[22px] sm:px-7">
        {/* KPI Strip */}
        <div className="mb-[22px] grid grid-cols-[repeat(auto-fit,minmax(180px,1fr))] gap-3">
          {kpis.map((k) => {
            const KpiIcon = k.Icon;
            const inner = (
              <>
                <div className="flex items-center gap-1.5 text-[11.5px] font-semibold uppercase tracking-[0.04em] text-content-muted">
                  <KpiIcon
                    size={k.iconSize}
                    style={{ color: k.iconColor }}
                  />{" "}
                  {k.label}
                </div>
                <div className="mb-1 mt-1.5 font-display text-[28px] font-extrabold leading-none text-content-primary">{k.value}</div>
                <div className="flex items-center gap-1 text-xs text-content-muted">{k.sub}</div>
              </>
            );
            return k.href ? (
              <Link key={k.label} href={k.href} className="rounded-xl border border-border bg-surface-elevated px-[18px] py-4 transition-colors hover:border-[var(--accent-border)]">
                {inner}
              </Link>
            ) : (
              <div key={k.label} className="rounded-xl border border-border bg-surface-elevated px-[18px] py-4 transition-colors hover:border-[var(--accent-border)]">
                {inner}
              </div>
            );
          })}
        </div>

        {/* ROW: Recent Alerts + Tickets Status + Channels */}
        <div className="mb-3.5 grid grid-cols-1 gap-3.5 lg:grid-cols-[1.4fr_1fr_1fr]">
          {/* Recent Alerts */}
          <div className="rounded-xl border border-border bg-surface-elevated p-[18px]">
            <div className="mb-3.5 flex items-center justify-between">
              <div className="flex items-center gap-2 font-display text-[14.5px] font-bold text-content-primary">
                <BellRing size={15} style={{ color: "#EF4444" }} /> Recent
                Alerts
              </div>
              <Link href="/dashboard/alerts" className="cursor-pointer text-[12.5px] font-semibold text-[var(--accent)] hover:underline">
                View all →
              </Link>
            </div>
            {recentAlerts.length === 0 ? (
              <div
                style={{
                  padding: "18px 0",
                  textAlign: "center",
                  fontSize: "13px",
                  color: "var(--text-muted)",
                }}
              >
                No alerts in this period.
              </div>
            ) : (
              <div className="flex flex-col gap-2.5">
                {recentAlerts.map((a) => {
                  const v = alertVisual(a.type);
                  const AlertIcon = v.Icon;
                  return (
                    <Link
                      key={a.id}
                      href="/dashboard/alerts"
                      className="flex cursor-pointer items-center gap-2.5 rounded-lg px-2.5 py-[9px] transition-colors hover:bg-surface-hover"
                    >
                      <div
                        className="flex size-8 shrink-0 items-center justify-center rounded-lg"
                        style={{ background: v.bg, color: v.fg }}
                      >
                        <AlertIcon size={16} />
                      </div>
                      <div className="min-w-0 flex-1 text-[13px] text-content-body">{a.title}</div>
                      <div className="shrink-0 text-[11.5px] text-content-dim">{timeAgo(a.createdAt)}</div>
                    </Link>
                  );
                })}
              </div>
            )}
          </div>

          {/* Tickets Status */}
          <div className="rounded-xl border border-border bg-surface-elevated p-[18px]">
            <div className="mb-3.5 flex items-center justify-between">
              <div className="flex items-center gap-2 font-display text-[14.5px] font-bold text-content-primary">
                <Ticket size={15} style={{ color: "#F97316" }} /> Tickets Status
              </div>
              <Link href="/dashboard/tickets" className="cursor-pointer text-[12.5px] font-semibold text-[var(--accent)] hover:underline">
                View all →
              </Link>
            </div>
            <div style={{ marginBottom: "14px" }}>
              {ticketRows.map((row) => (
                <div className="mb-2.5 flex items-center gap-2.5 text-[13px]" key={row.label}>
                  <div className="w-[60px] shrink-0 font-semibold text-content-body">{row.label}</div>
                  <div className="h-2 flex-1 overflow-hidden rounded-full bg-surface-input">
                    <div
                      className="h-full rounded-full"
                      style={{
                        width: `${(row.value / ticketDenom) * 100}%`,
                        background: row.color,
                      }}
                    />
                  </div>
                  <div className="w-[38px] text-right text-[12.5px] font-semibold text-content-muted">{row.value}</div>
                </div>
              ))}
            </div>
            <div
              style={{
                paddingTop: "10px",
                borderTop: "1px solid #F1F5F9",
                fontSize: "12.5px",
                color: "var(--text-muted)",
              }}
            >
              <strong style={{ color: "var(--text-primary)" }}>
                {ticketsCreated}
              </strong>{" "}
              tickets created {periodLabel}
            </div>
          </div>

          {/* Channels */}
          <div className="rounded-xl border border-border bg-surface-elevated p-[18px]">
            <div className="mb-3.5 flex items-center justify-between">
              <div className="flex items-center gap-2 font-display text-[14.5px] font-bold text-content-primary">
                <PlugZap size={15} style={{ color: "#22C55E" }} /> Channels
              </div>
              <Link
                href="/dashboard/settings/integrations"
                className="cursor-pointer text-[12.5px] font-semibold text-[var(--accent)] hover:underline"
              >
                Manage →
              </Link>
            </div>
            <div>
              {channels.map((ch) => (
                <div className="mb-2 flex items-center justify-between rounded-[10px] bg-surface-input px-3 py-2.5" key={ch.name}>
                  <div className="flex items-center gap-2.5 text-[13.5px] font-semibold text-content-primary">
                    <span
                      className="size-2 shrink-0 rounded-full"
                      style={{ background: ch.dot }}
                    />{" "}
                    {ch.name}
                  </div>
                  <div className="text-xs text-content-muted">{ch.status}</div>
                </div>
              ))}
            </div>
          </div>
        </div>

        {/* ROW: Reviews by Rating + AI Performance */}
        <div className="mb-3.5 grid grid-cols-1 gap-3.5 lg:grid-cols-2">
          {/* Reviews by Rating */}
          <div className="rounded-xl border border-border bg-surface-elevated p-[18px]">
            <div className="mb-3.5 flex items-center justify-between">
              <div className="flex items-center gap-2 font-display text-[14.5px] font-bold text-content-primary">
                <Star size={15} fill="currentColor" style={{ color: "#F59E0B" }} />{" "}
                Reviews by Rating ({periodLabel})
              </div>
              <Link href="/dashboard/reviews" className="cursor-pointer text-[12.5px] font-semibold text-[var(--accent)] hover:underline">
                View inbox →
              </Link>
            </div>
            {reviewTotal === 0 ? (
              <div
                style={{
                  padding: "18px 0",
                  textAlign: "center",
                  fontSize: "13px",
                  color: "var(--text-muted)",
                }}
              >
                No reviews yet.
              </div>
            ) : (
              <>
                <div>
                  {[5, 4, 3, 2, 1].map((rt) => (
                    <div className="mb-2.5 flex items-center gap-2.5 text-[13px]" key={rt}>
                      <div className="w-[60px] shrink-0 font-semibold text-content-body">{rt} ★</div>
                      <div className="h-2 flex-1 overflow-hidden rounded-full bg-surface-input">
                        <div
                          className="h-full rounded-full"
                          style={{
                            width: `${(ratingDist[rt] / maxRating) * 100}%`,
                            background: ratingColors[rt],
                          }}
                        />
                      </div>
                      <div className="w-[38px] text-right text-[12.5px] font-semibold text-content-muted">{ratingDist[rt]}</div>
                    </div>
                  ))}
                </div>
                <div
                  style={{
                    paddingTop: "12px",
                    marginTop: "10px",
                    borderTop: "1px solid #F1F5F9",
                    display: "flex",
                    justifyContent: "space-between",
                    fontSize: "12.5px",
                  }}
                >
                  <span style={{ color: "var(--text-muted)" }}>
                    Total:{" "}
                    <strong style={{ color: "var(--text-primary)" }}>
                      {reviewTotal}
                    </strong>
                  </span>
                  <span style={{ color: "var(--text-muted)" }}>
                    Avg:{" "}
                    <strong style={{ color: "var(--text-primary)" }}>
                      {avgRating} ★
                    </strong>
                  </span>
                  <span style={{ color: "var(--text-muted)" }}>
                    Reply rate:{" "}
                    <strong style={{ color: "var(--text-primary)" }}>
                      {replyRate}
                    </strong>
                  </span>
                </div>
              </>
            )}
          </div>

          {/* AI Performance */}
          <div className="rounded-xl border border-border bg-surface-elevated p-[18px]">
            <div className="mb-3.5 flex items-center justify-between">
              <div className="flex items-center gap-2 font-display text-[14.5px] font-bold text-content-primary">
                <Sparkles size={15} style={{ color: "var(--accent)" }} /> AI
                Performance
              </div>
              <Link href="/dashboard/ai-agent" className="cursor-pointer text-[12.5px] font-semibold text-[var(--accent)] hover:underline">
                AI Setup →
              </Link>
            </div>
            <div
              style={{
                display: "grid",
                gridTemplateColumns: "1fr 1fr",
                gap: "12px",
                marginBottom: "14px",
              }}
            >
              {aiStats.map((s) => (
                <div
                  key={s.label}
                  style={{
                    padding: "12px",
                    background: "var(--bg-input)",
                    borderRadius: "10px",
                    textAlign: "center",
                  }}
                >
                  <div
                    style={{
                      fontFamily: "'Bricolage Grotesque',sans-serif",
                      fontSize: "24px",
                      fontWeight: 800,
                      color: s.color,
                    }}
                  >
                    {s.value}
                  </div>
                  <div
                    style={{
                      fontSize: "11.5px",
                      color: "var(--text-muted)",
                      marginTop: "2px",
                    }}
                  >
                    {s.label}
                  </div>
                </div>
              ))}
            </div>
            <div
              style={{
                padding: "10px",
                background: "#1a35d80c",
                border: "1px solid #1a35d850",
                borderRadius: "8px",
                fontSize: "12.5px",
                color: "var(--text-body)",
                display: "flex",
                alignItems: "center",
                gap: "8px",
              }}
            >
              <Lightbulb size={15} style={{ color: "var(--accent)" }} />
              <span>
                {aiTip}
              </span>
            </div>
          </div>
        </div>

        {/* ROW: Quick Actions + Plan & Usage */}
        <div className="mb-3.5 grid grid-cols-1 gap-3.5 lg:grid-cols-2">
          {/* Quick Actions */}
          <div className="rounded-xl border border-border bg-surface-elevated p-[18px]">
            <div className="mb-3.5 flex items-center justify-between">
              <div className="flex items-center gap-2 font-display text-[14.5px] font-bold text-content-primary">
                <Zap size={15} style={{ color: "#F59E0B" }} /> Quick Actions
              </div>
            </div>
            <div className="grid grid-cols-[repeat(auto-fit,minmax(140px,1fr))] gap-2.5">
              {quickActions.map((qa) => {
                const ActionIcon = qa.Icon;
                return (
                  <Link
                    key={qa.label}
                    href={qa.href}
                    className="group cursor-pointer rounded-[10px] border border-border bg-surface-input px-3 py-3.5 text-center transition-all hover:border-[var(--accent)] hover:bg-[var(--accent-softest)]"
                    style={{ display: "block", textDecoration: "none" }}
                  >
                    <ActionIcon size={22} className="mb-1.5 block text-[22px] text-[var(--accent)]" />
                    <div className="text-[12.5px] font-semibold text-content-primary group-hover:text-[var(--accent)]">{qa.label}</div>
                  </Link>
                );
              })}
            </div>
          </div>

          {/* Plan & Usage */}
          <div className="rounded-xl border border-border bg-surface-elevated p-[18px]">
            <div className="mb-3.5 flex items-center justify-between">
              <div className="flex items-center gap-2 font-display text-[14.5px] font-bold text-content-primary">
                <CreditCard size={15} style={{ color: "var(--accent)" }} /> Plan
                &amp; Usage
              </div>
              <Link
                href="/dashboard/settings/billing"
                className="cursor-pointer text-[12.5px] font-semibold text-[var(--accent)] hover:underline"
              >
                Billing →
              </Link>
            </div>
            <div
              style={{
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
                marginBottom: "14px",
              }}
            >
              <div>
                <div
                  style={{
                    fontFamily: "'Bricolage Grotesque',sans-serif",
                    fontSize: "18px",
                    fontWeight: 700,
                    color: "var(--text-primary)",
                  }}
                >
                  {planName}
                </div>
                <div
                  style={{
                    fontSize: "12.5px",
                    color: "var(--text-muted)",
                    marginTop: "2px",
                  }}
                >
                  Manage your subscription
                </div>
              </div>
              <span className="sb-plan-tier sb-plan-tier-starter">
                {planTier}
              </span>
            </div>
            <div style={{ marginBottom: "12px" }}>
              <div
                style={{
                  display: "flex",
                  justifyContent: "space-between",
                  fontSize: "12px",
                  marginBottom: "5px",
                }}
              >
                <span style={{ color: "var(--text-muted)" }}>AI Credits</span>
                <span style={{ color: "var(--text-primary)", fontWeight: 600 }}>
                  {creditsUsed.toLocaleString()} /{" "}
                  {creditsTotal < 0 ? "∞" : creditsTotal.toLocaleString()}
                </span>
              </div>
              <div className="h-2 flex-1 overflow-hidden rounded-full bg-surface-input" style={{ height: "10px" }}>
                <div
                  className="h-full rounded-full"
                  style={{
                    width: `${creditsPct}%`,
                    background: "var(--accent)",
                  }}
                />
              </div>
            </div>
            <div style={{ marginBottom: "12px" }}>
              <div
                style={{
                  display: "flex",
                  justifyContent: "space-between",
                  fontSize: "12px",
                  marginBottom: "5px",
                }}
              >
                <span style={{ color: "var(--text-muted)" }}>
                  Active Conversations
                </span>
                <span style={{ color: "var(--text-primary)", fontWeight: 600 }}>
                  {activeChats}
                </span>
              </div>
              <div className="h-2 flex-1 overflow-hidden rounded-full bg-surface-input" style={{ height: "10px" }}>
                <div
                  className="h-full rounded-full"
                  style={{
                    width: `${activeChats > 0 ? 100 : 0}%`,
                    background: "#3B82F6",
                  }}
                />
              </div>
            </div>
            <div style={{ marginBottom: "14px" }}>
              <div
                style={{
                  display: "flex",
                  justifyContent: "space-between",
                  fontSize: "12px",
                  marginBottom: "5px",
                }}
              >
                <span style={{ color: "var(--text-muted)" }}>Businesses</span>
                <span style={{ color: "var(--text-primary)", fontWeight: 600 }}>
                  {businessLabel}
                </span>
              </div>
              <div className="h-2 flex-1 overflow-hidden rounded-full bg-surface-input" style={{ height: "10px" }}>
                <div
                  className="h-full rounded-full"
                  style={{ width: `${businessPct}%`, background: "#F59E0B" }}
                />
              </div>
            </div>
            <Link
              href="/dashboard/settings/billing"
              className="dash-btn-accent"
              style={{
                width: "100%",
                fontSize: "13.5px",
                padding: "9px",
                textDecoration: "none",
              }}
            >
              <ArrowUp size={13} /> Upgrade Plan
            </Link>
          </div>
        </div>
      </div>
    </div>
  );
}
