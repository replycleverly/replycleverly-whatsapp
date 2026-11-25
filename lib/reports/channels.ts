import "server-only";

import {
  getConversationsStatisticsReport,
  type ConversationStat,
  type ReportRange,
} from "@/lib/reports/queries";

/**
 * Channel report: how conversations, messages, ratings and response times
 * split across the channels (web, WhatsApp, email, …) a business receives on.
 * Built from the same per-conversation stats as the Conversation report, so
 * the two never disagree about the same window.
 */

export type ChannelReportRow = {
  key: string;
  label: string;
  conversations: number;
  /** Share of all conversations in the window, 0–100 (rounded). */
  sharePct: number;
  inboundMessages: number;
  outboundMessages: number;
  ratedUp: number;
  ratedDown: number;
  /** Satisfied share of rated conversations (%), null when none rated. */
  satisfiedPct: number | null;
  /** Mean first response in seconds, null when not derivable. */
  avgResponseSeconds: number | null;
};

export type ChannelTrendPoint = {
  /** UTC day, YYYY-MM-DD. */
  day: string;
  /** Conversations started that day, keyed by channel key. */
  [channelKey: string]: number | string;
};

export type ChannelReport = {
  totalConversations: number;
  totalMessages: number;
  rows: ChannelReportRow[];
  /** Channel keys in chart order (busiest first), for the trend series. */
  trendChannels: { key: string; label: string }[];
  trend: ChannelTrendPoint[];
};

const DAY_MS = 86_400_000;
/** Longest daily series we draw; wider windows are clipped to the latest days. */
const MAX_TREND_DAYS = 120;

function mean(values: (number | null)[]): number | null {
  const v = values.filter((x): x is number => x !== null);
  return v.length ? Math.round(v.reduce((a, b) => a + b, 0) / v.length) : null;
}

export function buildChannelReport(all: ConversationStat[]): ChannelReport {
  const byChannel = new Map<string, ConversationStat[]>();
  for (const c of all) {
    const list = byChannel.get(c.channel);
    if (list) list.push(c);
    else byChannel.set(c.channel, [c]);
  }

  const rows: ChannelReportRow[] = [...byChannel.entries()]
    .map(([key, list]) => {
      const up = list.filter((c) => c.thumb === "up").length;
      const down = list.filter((c) => c.thumb === "down").length;
      const rated = list.filter((c) => c.thumb !== "none").length;
      return {
        key,
        label: list[0]!.channelLabel,
        conversations: list.length,
        sharePct: all.length ? Math.round((list.length / all.length) * 100) : 0,
        inboundMessages: list.reduce((s, c) => s + c.inboundMessages, 0),
        outboundMessages: list.reduce((s, c) => s + c.outboundMessages, 0),
        ratedUp: up,
        ratedDown: down,
        satisfiedPct: rated ? Math.round((up / rated) * 100) : null,
        avgResponseSeconds: mean(list.map((c) => c.responseSeconds)),
      };
    })
    .sort(
      (a, b) => b.conversations - a.conversations || a.label.localeCompare(b.label),
    );

  // Daily conversations per channel, continuous from the first to the last day.
  const trend: ChannelTrendPoint[] = [];
  if (all.length) {
    const dayOf = (c: ConversationStat) => c.createdAtISO.slice(0, 10);
    const days = all.map(dayOf).sort();
    const first = Date.parse(`${days[0]}T00:00:00Z`);
    const last = Date.parse(`${days[days.length - 1]}T00:00:00Z`);
    const from = Math.max(first, last - (MAX_TREND_DAYS - 1) * DAY_MS);
    const points = new Map<string, ChannelTrendPoint>();
    for (let t = from; t <= last; t += DAY_MS) {
      const day = new Date(t).toISOString().slice(0, 10);
      const point: ChannelTrendPoint = { day };
      for (const r of rows) point[r.key] = 0;
      points.set(day, point);
    }
    for (const c of all) {
      const point = points.get(dayOf(c));
      if (point) point[c.channel] = (point[c.channel] as number) + 1;
    }
    trend.push(...points.values());
  }

  return {
    totalConversations: all.length,
    totalMessages: rows.reduce(
      (s, r) => s + r.inboundMessages + r.outboundMessages,
      0,
    ),
    rows,
    trendChannels: rows.map((r) => ({ key: r.key, label: r.label })),
    trend,
  };
}

export async function getChannelReport(
  teamId: string,
  range: ReportRange,
): Promise<ChannelReport> {
  const stats = await getConversationsStatisticsReport(teamId, range);
  return buildChannelReport(stats.conversations);
}
