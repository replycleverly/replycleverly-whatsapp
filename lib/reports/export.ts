import "server-only";

import * as XLSX from "xlsx";

import {
  getCsatReport,
  getConversationsStatisticsReport,
  getDashboardReport,
  getLabelsReport,
  getMessageFeedbackReport,
  getReportsAgentStats,
  type ConversationStat,
  type ReportRange,
} from "@/lib/reports/queries";
import { getChannelReport } from "@/lib/reports/channels";
import {
  getBookingActivityReport,
  parseBookingReportPeriod,
} from "@/lib/reports/booking-activity";
import {
  formatDashboardDay,
  resolveDashboardRange,
  type DashboardRangeKey,
} from "@/lib/dashboard/date-range";
import type { FeatureKey, PlanFeatures } from "@/lib/plans/entitlements";

/**
 * Excel exports of the Reports pages. Each workbook is built on the server
 * from the same queries, date window and plan narrowing as the page it comes
 * from, so the file matches what the page shows for the same URL params.
 */

type Cell = string | number | null;
type Sheet = { name: string; rows: Cell[][] };

type ExportParams = {
  range?: string | null;
  from?: string | null;
  to?: string | null;
  /** Booking Reports only: day | week | month | year. */
  period?: string | null;
  /** CSAT report only: a channel key, or absent for all channels. */
  channel?: string | null;
};

type ExportContext = {
  teamId: string;
  features: PlanFeatures;
  range: ReportRange;
  params: ExportParams;
};

type ReportExport = {
  /** The page this export mirrors — its route permission applies. */
  route: string;
  /** Entitlement gating the page (and so the export). */
  featureKey: FeatureKey;
  title: string;
  /** Refusal shown when the plan does not include this report. */
  lockedMessage: string;
  /** Must match the page's DEFAULT_RANGE. */
  defaultRange: DashboardRangeKey;
  build: (ctx: ExportContext) => Promise<Sheet[]>;
};

function pct(part: number, whole: number): Cell {
  return whole > 0 ? Math.round((part / whole) * 100) : null;
}

function averageResponse(rows: ConversationStat[]): number | null {
  const vals = rows
    .map((r) => r.responseSeconds)
    .filter((v): v is number => v !== null);
  if (vals.length === 0) return null;
  return Math.round(vals.reduce((a, b) => a + b, 0) / vals.length);
}

const REPORTS = {
  overview: {
    route: "/dashboard/reports",
    // Same gate as the overview page: every plan reaches it, and the content
    // narrows to what the plan includes.
    featureKey: "csatReports",
    title: "Reports overview",
    lockedMessage: "Reports are not included in your plan.",
    defaultRange: "30d",
    async build({ teamId, features, range }) {
      const showBusinessStats = features.conversationReports;
      const [business, csat, feedback] = await Promise.all([
        showBusinessStats ? getDashboardReport(teamId, range) : null,
        getCsatReport(teamId, range),
        getMessageFeedbackReport(teamId, range),
      ]);
      const csatAverage = csat.total > 0 ? Number(csat.average.toFixed(1)) : null;
      if (!business) {
        return [
          {
            name: "Summary",
            rows: [
              ["Ratings received", csat.total],
              ["Average CSAT score (out of 5)", csatAverage],
              ["Replies rated", feedback.total],
              ["Helpful", feedback.up],
              ["Not helpful", feedback.down],
              ["Helpful rate (%)", feedback.total > 0 ? feedback.positivePct : null],
            ],
          },
        ];
      }
      return [
        {
          name: "Summary",
          rows: [
            ["Contacts", business.contacts],
            ["Conversations", business.conversations],
            ["Open tickets", business.openTickets],
            ["Resolved tickets", business.resolvedTickets],
            ["Reviews", business.totalReviews],
            ["Average review rating", Number(business.averageRating.toFixed(1))],
            ["Campaigns", business.campaigns],
            ["Average CSAT score (out of 5)", csatAverage],
          ],
        },
        {
          name: "Tickets by status",
          rows: [
            ["Status", "Tickets"],
            ...business.ticketsByStatus.map((r) => [r.status, r.value]),
          ],
        },
      ];
    },
  },

  conversations: {
    route: "/dashboard/reports/conversations",
    featureKey: "conversationReports",
    title: "Conversation report",
    lockedMessage: "Conversation reports are not included in your plan.",
    defaultRange: "30d",
    async build({ teamId, range }) {
      const report = await getConversationsStatisticsReport(teamId, range);
      const all = report.conversations;
      const up = all.filter((c) => c.thumb === "up").length;
      const down = all.filter((c) => c.thumb === "down").length;
      const rated = all.filter((c) => c.thumb !== "none").length;

      const byAgent = new Map<string, ConversationStat[]>();
      const byChannel = new Map<string, ConversationStat[]>();
      for (const c of all) {
        byAgent.set(c.agentKey, [...(byAgent.get(c.agentKey) ?? []), c]);
        byChannel.set(c.channel, [...(byChannel.get(c.channel) ?? []), c]);
      }
      const count = (rows: ConversationStat[], thumb: string) =>
        rows.filter((c) => c.thumb === thumb).length;

      return [
        {
          name: "Summary",
          rows: [
            ["Conversations", all.length],
            ["Rated up", up],
            ["Rated down", down],
            ["Satisfied (%)", pct(up, rated)],
            ["Average first response (seconds)", averageResponse(all)],
          ],
        },
        {
          name: "By agent",
          rows: [
            ["Agent", "Conversations", "Rated up", "Rated down", "Average first response (seconds)"],
            ...[...byAgent.values()]
              .sort((a, b) => b.length - a.length)
              .map((rows) => [
                rows[0]!.agentName,
                rows.length,
                count(rows, "up"),
                count(rows, "down"),
                averageResponse(rows),
              ]),
          ],
        },
        {
          name: "By channel",
          rows: [
            ["Channel", "Conversations", "Inbound messages", "Outbound messages", "Rated up", "Rated down", "Average first response (seconds)"],
            ...[...byChannel.values()]
              .sort((a, b) => b.length - a.length)
              .map((rows) => [
                rows[0]!.channelLabel,
                rows.length,
                rows.reduce((s, c) => s + c.inboundMessages, 0),
                rows.reduce((s, c) => s + c.outboundMessages, 0),
                count(rows, "up"),
                count(rows, "down"),
                averageResponse(rows),
              ]),
          ],
        },
        {
          name: "Conversations",
          rows: [
            ["Started", "Channel", "Agent", "CSAT rating", "First response (seconds)", "Inbound messages", "Outbound messages"],
            ...all.map((c) => [
              c.createdAtISO,
              c.channelLabel,
              c.agentName,
              c.rating > 0 ? c.rating : null,
              c.responseSeconds,
              c.inboundMessages,
              c.outboundMessages,
            ]),
          ],
        },
      ];
    },
  },

  channels: {
    route: "/dashboard/reports/channels",
    featureKey: "conversationReports",
    title: "Channel report",
    lockedMessage: "Channel reports are not included in your plan.",
    defaultRange: "30d",
    async build({ teamId, range }) {
      const report = await getChannelReport(teamId, range);
      return [
        {
          name: "Summary",
          rows: [
            ["Conversations", report.totalConversations],
            ["Messages", report.totalMessages],
            ["Active channels", report.rows.length],
          ],
        },
        {
          name: "By channel",
          rows: [
            ["Channel", "Conversations", "Share (%)", "Customer messages", "Replies", "Rated up", "Rated down", "Satisfied (%)", "Average first response (seconds)"],
            ...report.rows.map((r) => [
              r.label,
              r.conversations,
              r.sharePct,
              r.inboundMessages,
              r.outboundMessages,
              r.ratedUp,
              r.ratedDown,
              r.satisfiedPct,
              r.avgResponseSeconds,
            ]),
          ],
        },
        {
          name: "Daily conversations",
          rows: [
            ["Day (UTC)", ...report.trendChannels.map((c) => c.label), "Total"],
            ...report.trend.map((p) => [
              p.day,
              ...report.trendChannels.map((c) => p[c.key] as number),
              report.trendChannels.reduce((s, c) => s + (p[c.key] as number), 0),
            ]),
          ],
        },
      ];
    },
  },

  agents: {
    route: "/dashboard/reports/agents",
    featureKey: "inboxReports",
    title: "Agent report",
    lockedMessage: "Agent reports are not included in your plan.",
    defaultRange: "30d",
    async build({ teamId, range }) {
      const report = await getReportsAgentStats(teamId, range);
      const open = report.openConversations;
      const status = report.agentStatus;
      return [
        {
          name: "Summary",
          rows: [
            ["Open conversations", open.open],
            ["Unattended", open.unattended],
            ["Unassigned", open.unassigned],
            ["Pending", open.pending],
            ["Agents online (now)", status.online],
            ["Agents busy (now)", status.busy],
            ["Agents offline (now)", status.offline],
          ],
        },
        {
          name: "By agent",
          rows: [
            ["Agent", "Email", "Open", "Unattended"],
            ...report.byAgent.map((r) => [r.name, r.email, r.open, r.unattended]),
          ],
        },
      ];
    },
  },

  labels: {
    route: "/dashboard/reports/labels",
    featureKey: "labelReports",
    title: "Label report",
    lockedMessage: "Label reports are not included in your plan.",
    defaultRange: "30d",
    async build({ teamId, range }) {
      const report = await getLabelsReport(teamId, range);
      return [
        {
          name: "Summary",
          rows: [
            ["Labels", report.rows.length],
            ["Conversations", report.totalConversations],
            ["Unlabeled", report.unlabeled],
          ],
        },
        {
          name: "By label",
          rows: [
            ["Label", "Open", "Resolved", "Other", "Total"],
            ...report.rows.map((r) => [
              r.name,
              r.open,
              r.resolved,
              Math.max(r.total - r.open - r.resolved, 0),
              r.total,
            ]),
          ],
        },
      ];
    },
  },

  bookings: {
    route: "/dashboard/reports/bookings",
    featureKey: "smartBooking",
    title: "Booking report",
    lockedMessage: "Booking reports are not included in your plan.",
    defaultRange: "30d",
    async build({ teamId, range, params }) {
      const period = parseBookingReportPeriod(params.period ?? undefined);
      // Same window the page hands over: the picker's days, business zone.
      const lastDay = range.end ? new Date(range.end) : null;
      lastDay?.setDate(lastDay.getDate() - 1);
      const report = await getBookingActivityReport(teamId, period, {
        from: formatDashboardDay(range.start),
        to: lastDay ? formatDashboardDay(lastDay) : null,
      });

      const totals = { booked: 0, cancelled: 0, rescheduled: 0 };
      for (const row of report.rows) totals[row.eventType] += row.count;

      const grouped = (keyOf: (r: (typeof report.rows)[number]) => string, nameOf: (key: string) => string) => {
        const cells = new Map<string, { period: string; name: string; booked: number; cancelled: number; rescheduled: number }>();
        for (const row of report.rows) {
          const key = keyOf(row);
          const id = `${row.period}\u0000${key}`;
          const cell = cells.get(id) ?? { period: row.period, name: nameOf(key), booked: 0, cancelled: 0, rescheduled: 0 };
          cell[row.eventType] += row.count;
          cells.set(id, cell);
        }
        return [...cells.values()]
          .sort((a, b) => b.period.localeCompare(a.period) || a.name.localeCompare(b.name))
          .map((c) => [c.period, c.name, c.booked, c.cancelled, c.rescheduled, c.booked + c.cancelled + c.rescheduled]);
      };

      return [
        {
          name: "Summary",
          rows: [
            ["Grouped by", period],
            ["Time zone", report.timezone],
            ["Bookings", totals.booked],
            ["Cancellations", totals.cancelled],
            ["Reschedules", totals.rescheduled],
          ],
        },
        {
          name: "By team member",
          rows: [
            ["Period start", "Team member", "Bookings", "Cancellations", "Reschedules", "Total"],
            ...grouped((r) => r.actorKey, (k) => report.actors[k]?.name ?? "Unknown"),
          ],
        },
        {
          name: "By resource",
          rows: [
            ["Period start", "Resource", "Bookings", "Cancellations", "Reschedules", "Total"],
            ...grouped((r) => r.resourceId, (k) => report.resources[k]?.name ?? "Removed resource"),
          ],
        },
      ];
    },
  },

  csat: {
    route: "/dashboard/reports/csat",
    featureKey: "csatReports",
    title: "CSAT report",
    lockedMessage: "CSAT reports are not included in your plan.",
    defaultRange: "30d",
    async build({ teamId, range, params }) {
      const csat = await getCsatReport(teamId, range, params.channel);
      const channelName = params.channel
        ? (csat.byChannel.find((c) => c.key === params.channel)?.label ??
          params.channel)
        : "All channels";
      const satisfied = csat.distribution
        .filter((d) => d.score >= 4)
        .reduce((a, d) => a + d.count, 0);
      return [
        {
          name: "Summary",
          rows: [
            ["Channel", channelName],
            ["Ratings received", csat.total],
            ["Average score (out of 5)", csat.total > 0 ? Number(csat.average.toFixed(1)) : null],
            ["Satisfaction, 4★ and above (%)", pct(satisfied, csat.total)],
            ["Ratings from conversations", csat.bySource.conversations],
            ["Ratings from tickets", csat.bySource.tickets],
          ],
        },
        {
          name: "Score distribution",
          rows: [
            ["Score", "Ratings"],
            ...[...csat.distribution]
              .sort((a, b) => b.score - a.score)
              .map((d) => [d.score, d.count]),
          ],
        },
        {
          name: "By channel",
          rows: [
            ["Channel", "Ratings", "Average score (out of 5)", "Satisfaction, 4★ and above (%)", "5★", "4★", "3★", "2★", "1★"],
            ...csat.byChannel.map((c) => [
              c.label,
              c.total,
              Number(c.average.toFixed(1)),
              c.satisfiedPct,
              ...[...c.distribution].reverse(),
            ]),
          ],
        },
      ];
    },
  },

  feedback: {
    route: "/dashboard/reports/feedback",
    featureKey: "messageFeedbackReports",
    title: "Message feedback report",
    lockedMessage: "Message feedback is not included in your plan.",
    defaultRange: "30d",
    async build({ teamId, range }) {
      const report = await getMessageFeedbackReport(teamId, range);
      return [
        {
          name: "Summary",
          rows: [
            ["Replies rated", report.total],
            ["Helpful", report.up],
            ["Not helpful", report.down],
            ["Helpful rate (%)", report.total > 0 ? report.positivePct : null],
          ],
        },
        {
          name: "By channel",
          rows: [
            ["Channel", "Helpful", "Not helpful", "Total"],
            ...report.byChannel.map((r) => [r.label, r.up, r.down, r.total]),
          ],
        },
        {
          name: "Recent unhelpful replies",
          rows: [
            ["Sent", "Channel", "Reply"],
            ...report.recentUnhelpful.map((r) => [
              r.createdAtISO.slice(0, 10),
              r.channelLabel,
              r.excerpt,
            ]),
          ],
        },
      ];
    },
  },
} satisfies Record<string, ReportExport>;

export type ReportExportSlug = keyof typeof REPORTS;

export function getReportExport(slug: string): ReportExport | null {
  return Object.hasOwn(REPORTS, slug) ? REPORTS[slug as ReportExportSlug] : null;
}

/** Column widths from the longest value in each column (capped). */
function columnWidths(rows: Cell[][]): XLSX.ColInfo[] {
  const widths: number[] = [];
  for (const row of rows) {
    row.forEach((cell, i) => {
      const len = cell === null ? 0 : String(cell).length;
      widths[i] = Math.min(Math.max(widths[i] ?? 8, len + 2), 60);
    });
  }
  return widths.map((wch) => ({ wch }));
}

/**
 * Build the .xlsx for one report. The first sheet opens with what the file
 * covers (report, window, generated time), then the report's own summary.
 */
export async function buildReportWorkbook(
  slug: ReportExportSlug,
  report: ReportExport,
  ctx: { teamId: string; features: PlanFeatures; params: ExportParams },
): Promise<{ buffer: Buffer; filename: string }> {
  const resolved = resolveDashboardRange(
    ctx.params.range,
    ctx.params.from,
    ctx.params.to,
    report.defaultRange,
  );
  const lastDay = new Date(resolved.end ?? new Date());
  if (resolved.end) lastDay.setDate(lastDay.getDate() - 1);
  const firstDay = formatDashboardDay(resolved.start);
  const lastDayStr = formatDashboardDay(lastDay);

  const sheets = await report.build({
    teamId: ctx.teamId,
    features: ctx.features,
    range: { start: resolved.start, end: resolved.end },
    params: ctx.params,
  });

  const header: Cell[][] = [
    ["Report", report.title],
    ["From", firstDay],
    ["To", lastDayStr],
    ["Generated (UTC)", new Date().toISOString().slice(0, 16).replace("T", " ")],
    [],
  ];

  const book = XLSX.utils.book_new();
  sheets.forEach((sheet, i) => {
    const rows = i === 0 ? [...header, ...sheet.rows] : sheet.rows;
    const ws = XLSX.utils.aoa_to_sheet(rows);
    ws["!cols"] = columnWidths(rows);
    // Sheet names: max 31 chars, no []:*?/\ — ours are fixed literals.
    XLSX.utils.book_append_sheet(book, ws, sheet.name.slice(0, 31));
  });

  const buffer = XLSX.write(book, { type: "buffer", bookType: "xlsx" }) as Buffer;
  return {
    buffer,
    filename: `${slug}-report-${firstDay}-to-${lastDayStr}.xlsx`,
  };
}
