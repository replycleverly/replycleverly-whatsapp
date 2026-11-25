"use client";

import { useMemo, useState } from "react";
import { Download } from "lucide-react";

import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import type {
  ConversationStat,
  ConversationsStatisticsReport,
} from "@/lib/reports/queries";
import { ChannelMessagesChart } from "./channel-messages-chart";
import {
  ConversationsTrendChart,
  type ConversationsTrendDatum,
} from "./conversations-trend-chart";

function formatDuration(seconds: number | null): string {
  if (seconds === null) return "—";
  if (seconds < 60) return `${seconds}s`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) {
    const rem = seconds % 60;
    return rem ? `${minutes}m ${rem}s` : `${minutes}m`;
  }
  const hours = Math.floor(minutes / 60);
  const remM = minutes % 60;
  return remM ? `${hours}h ${remM}m` : `${hours}h`;
}

function averageResponse(rows: ConversationStat[]): number | null {
  const vals = rows
    .map((r) => r.responseSeconds)
    .filter((v): v is number => v !== null);
  if (vals.length === 0) return null;
  return Math.round(vals.reduce((a, b) => a + b, 0) / vals.length);
}

type AgentSummary = {
  key: string;
  name: string;
  conversations: number;
  up: number;
  down: number;
  response: number | null;
};

type ChannelSummary = {
  key: string;
  label: string;
  conversations: number;
  inbound: number;
  outbound: number;
  up: number;
  down: number;
  response: number | null;
};

const DAY_MS = 24 * 60 * 60 * 1000;

function csvEscape(value: string): string {
  if (/[",\n]/.test(value)) {
    return `"${value.replace(/"/g, '""')}"`;
  }
  return value;
}

export function ConversationsStatistics({
  report,
  period,
}: {
  /** Already limited to the selected date window by the server. */
  report: ConversationsStatisticsReport;
  period: {
    /** Range key, used in the CSV file name. */
    key: string;
    /** Inclusive start of the window. */
    startISO: string;
    /** Exclusive end of the window ("now" for open-ended presets). */
    endISO: string;
  };
}) {
  const [channel, setChannel] = useState<string>("all");

  const filtered = useMemo(
    () =>
      channel === "all"
        ? report.conversations
        : report.conversations.filter((c) => c.channel === channel),
    [report.conversations, channel],
  );

  const kpis = useMemo(() => {
    const total = filtered.length;
    const up = filtered.filter((c) => c.thumb === "up").length;
    const down = filtered.filter((c) => c.thumb === "down").length;
    const rated = filtered.filter(
      (c) => c.thumb === "up" || c.thumb === "down" || c.thumb === "neutral",
    ).length;
    const satisfiedPct = rated > 0 ? Math.round((up / rated) * 100) : null;
    return {
      total,
      up,
      down,
      satisfiedPct,
      response: averageResponse(filtered),
    };
  }, [filtered]);

  const agents = useMemo<AgentSummary[]>(() => {
    const map = new Map<string, AgentSummary>();
    for (const c of filtered) {
      const existing = map.get(c.agentKey);
      const row =
        existing ??
        ({
          key: c.agentKey,
          name: c.agentName,
          conversations: 0,
          up: 0,
          down: 0,
          response: null,
        } as AgentSummary);
      row.conversations += 1;
      if (c.thumb === "up") row.up += 1;
      if (c.thumb === "down") row.down += 1;
      map.set(c.agentKey, row);
    }
    // Response time per agent computed on the filtered slice.
    for (const row of map.values()) {
      row.response = averageResponse(
        filtered.filter((c) => c.agentKey === row.key),
      );
    }
    return Array.from(map.values()).sort(
      (a, b) => b.conversations - a.conversations,
    );
  }, [filtered]);

  const channels = useMemo<ChannelSummary[]>(() => {
    const map = new Map<string, ChannelSummary>();
    for (const c of filtered) {
      const row = map.get(c.channel) ?? {
        key: c.channel,
        label: c.channelLabel,
        conversations: 0,
        inbound: 0,
        outbound: 0,
        up: 0,
        down: 0,
        response: null,
      };
      row.conversations += 1;
      row.inbound += c.inboundMessages;
      row.outbound += c.outboundMessages;
      if (c.thumb === "up") row.up += 1;
      if (c.thumb === "down") row.down += 1;
      map.set(c.channel, row);
    }
    for (const row of map.values()) {
      row.response = averageResponse(
        filtered.filter((c) => c.channel === row.key),
      );
    }
    return Array.from(map.values()).sort(
      (a, b) =>
        b.inbound + b.outbound - (a.inbound + a.outbound) ||
        a.label.localeCompare(b.label),
    );
  }, [filtered]);

  // Daily trend buckets across the active window (for the trend chart).
  const trend = useMemo(() => {
    const start = new Date(period.startISO).getTime();
    const end = new Date(period.endISO).getTime();
    const dayMs = DAY_MS;
    const buckets: ConversationsTrendDatum[] = [];
    for (let t = start; t < end; t += dayMs) {
      const d = new Date(t);
      buckets.push({
        label: d.toLocaleDateString(undefined, {
          month: "short",
          day: "numeric",
        }),
        fullLabel: d.toLocaleDateString(undefined, {
          weekday: "short",
          month: "short",
          day: "numeric",
          year: "numeric",
        }),
        count: 0,
      });
    }
    if (buckets.length === 0) return buckets;
    for (const c of filtered) {
      const idx = Math.floor((new Date(c.createdAtISO).getTime() - start) / dayMs);
      if (idx >= 0 && idx < buckets.length) buckets[idx]!.count += 1;
    }
    return buckets;
  }, [filtered, period.startISO, period.endISO]);

  function downloadCsv() {
    const header = [
      "Agent",
      "Conversations",
      "Rated up",
      "Rated down",
      "Avg response time (s)",
    ];
    const lines = [header.join(",")];
    for (const a of agents) {
      lines.push(
        [
          csvEscape(a.name),
          String(a.conversations),
          String(a.up),
          String(a.down),
          a.response === null ? "" : String(a.response),
        ].join(","),
      );
    }
    const blob = new Blob([lines.join("\n")], {
      type: "text/csv;charset=utf-8;",
    });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `conversations-statistics-${period.key}.csv`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  }

  if (!report.configured) {
    return (
      <Card className="p-5">
        <div className="text-sm font-medium">Conversations Statistics</div>
        <p className="mt-2 text-sm text-muted-foreground">
          Reporting is unavailable until the database is configured.
        </p>
      </Card>
    );
  }

  const channelPills = [{ key: "all", label: "All" }, ...report.channels];

  return (
    <Card className="p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="text-sm font-medium">Conversations Statistics</div>
          <p className="text-sm text-muted-foreground">
            Satisfaction and response performance across conversations.
          </p>
        </div>
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={downloadCsv}
          disabled={agents.length === 0}
        >
          <Download className="size-4" />
          Download CSV
        </Button>
      </div>

      {/* Channel filter pills */}
      <div className="mt-4 flex flex-wrap gap-2">
        {channelPills.map((p) => (
          <button
            key={p.key}
            type="button"
            onClick={() => setChannel(p.key)}
            className={cn(
              "rounded-full border px-3 py-1 text-xs transition-colors",
              channel === p.key
                ? "border-foreground bg-foreground text-background"
                : "border-border bg-card text-muted-foreground hover:bg-muted",
            )}
          >
            {p.label}
          </button>
        ))}
      </div>

      {/* KPI row */}
      <div className="mt-4 grid grid-cols-2 gap-3 lg:grid-cols-5">
        <Kpi label="Conversations" value={kpis.total} />
        <Kpi
          label="Satisfied visitors"
          value={kpis.satisfiedPct === null ? "—" : `${kpis.satisfiedPct}%`}
        />
        <Kpi label="Rated 👍" value={kpis.up} />
        <Kpi label="Rated 👎" value={kpis.down} />
        <Kpi label="Avg response time" value={formatDuration(kpis.response)} />
      </div>

      {/* New conversations per day */}
      <div className="mt-5">
        <div className="mb-2 text-xs font-medium text-muted-foreground">
          Conversations over time
        </div>
        {filtered.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            No conversations in this period.
          </p>
        ) : (
          <ConversationsTrendChart data={trend} />
        )}
      </div>

      {/* Per-channel messages + table */}
      <div className="mt-5">
        <div className="mb-2 text-xs font-medium text-muted-foreground">
          Messages by channel
        </div>
        {channels.length === 0 ? (
          <p className="text-sm text-muted-foreground">No data for this period.</p>
        ) : (
          <div className="flex flex-col gap-4">
            <ChannelMessagesChart data={channels} />
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-border text-left text-xs text-muted-foreground">
                    <th className="py-2 pr-3 font-medium">Channel</th>
                    <th className="py-2 px-3 text-right font-medium">
                      Conversations
                    </th>
                    <th className="py-2 px-3 text-right font-medium">
                      Customer messages
                    </th>
                    <th className="py-2 px-3 text-right font-medium">Replies</th>
                    <th className="py-2 px-3 text-right font-medium">
                      Total messages
                    </th>
                    <th className="py-2 px-3 text-right font-medium">Rated 👍</th>
                    <th className="py-2 px-3 text-right font-medium">Rated 👎</th>
                    <th className="py-2 pl-3 text-right font-medium">
                      Response time
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {channels.map((c) => (
                    <tr key={c.key} className="border-b border-border/60">
                      <td className="py-2 pr-3">{c.label}</td>
                      <td className="py-2 px-3 text-right tabular-nums">
                        {c.conversations}
                      </td>
                      <td className="py-2 px-3 text-right tabular-nums">
                        {c.inbound}
                      </td>
                      <td className="py-2 px-3 text-right tabular-nums">
                        {c.outbound}
                      </td>
                      <td className="py-2 px-3 text-right font-medium tabular-nums">
                        {c.inbound + c.outbound}
                      </td>
                      <td className="py-2 px-3 text-right tabular-nums">{c.up}</td>
                      <td className="py-2 px-3 text-right tabular-nums">{c.down}</td>
                      <td className="py-2 pl-3 text-right tabular-nums">
                        {formatDuration(c.response)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </div>

      {/* Per-agent table */}
      <div className="mt-5">
        <div className="mb-2 text-xs font-medium text-muted-foreground">
          By agent
        </div>
        {agents.length === 0 ? (
          <p className="text-sm text-muted-foreground">No data for this period.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-border text-left text-xs text-muted-foreground">
                  <th className="py-2 pr-3 font-medium">Agent</th>
                  <th className="py-2 px-3 text-right font-medium">
                    Conversations
                  </th>
                  <th className="py-2 px-3 text-right font-medium">Rated 👍</th>
                  <th className="py-2 px-3 text-right font-medium">Rated 👎</th>
                  <th className="py-2 pl-3 text-right font-medium">
                    Response time
                  </th>
                </tr>
              </thead>
              <tbody>
                {agents.map((a) => (
                  <tr key={a.key} className="border-b border-border/60">
                    <td className="py-2 pr-3">{a.name}</td>
                    <td className="py-2 px-3 text-right tabular-nums">
                      {a.conversations}
                    </td>
                    <td className="py-2 px-3 text-right tabular-nums">{a.up}</td>
                    <td className="py-2 px-3 text-right tabular-nums">{a.down}</td>
                    <td className="py-2 pl-3 text-right tabular-nums">
                      {formatDuration(a.response)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </Card>
  );
}

function Kpi({ label, value }: { label: string; value: string | number }) {
  return (
    <div className="rounded-[14px] border border-border bg-muted/30 p-3">
      <div className="text-xs text-muted-foreground">{label}</div>
      <div className="mt-1 text-xl font-semibold tabular-nums">{value}</div>
    </div>
  );
}
