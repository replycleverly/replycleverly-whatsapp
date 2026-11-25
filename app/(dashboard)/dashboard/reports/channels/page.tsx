import { getChannelReport } from "@/lib/reports/channels";
import { Card } from "@/components/ui/card";
import { DashboardDateRange } from "@/components/dashboard/dashboard-date-range";
import {
  ChannelTrendChart,
  ChannelVolumeChart,
} from "@/components/dashboard/reports/channel-report-charts";
import {
  resolveDashboardRange,
  type DashboardRangeKey,
} from "@/lib/dashboard/date-range";
import {
  guardReportPage,
  ReportPageHeader,
} from "@/components/dashboard/reports/report-page-guard";

// Same default as the other report pages.
const DEFAULT_RANGE: DashboardRangeKey = "30d";

const HEADING = "Channel Reports";
const SUBHEADING =
  "Where your conversations come from and how each channel performs.";

function formatSeconds(s: number | null): string {
  if (s === null) return "—";
  if (s < 60) return `${s}s`;
  if (s < 3600) return `${Math.round(s / 60)}m`;
  return `${(s / 3600).toFixed(1)}h`;
}

export default async function ChannelReportsPage({
  searchParams,
}: {
  searchParams: Promise<{ range?: string; from?: string; to?: string }>;
}) {
  const guard = await guardReportPage({
    route: "/dashboard/reports/channels",
    featureKey: "conversationReports",
    heading: HEADING,
    subheading: SUBHEADING,
    lockedTitle: "Channel reports are not included in your plan",
    lockedBody:
      "Compare volume, satisfaction and response times across WhatsApp, web chat, email and more. Upgrade to unlock channel reports.",
  });
  if ("blocked" in guard) return guard.blocked;

  const { range, from, to } = await searchParams;
  const resolved = resolveDashboardRange(range, from, to, DEFAULT_RANGE);
  // Conversations are counted by when they started (created_at).
  const report = await getChannelReport(guard.teamId, {
    start: resolved.start,
    end: resolved.end,
  });
  const periodHint =
    resolved.label.charAt(0).toUpperCase() + resolved.label.slice(1);
  const top = report.rows[0];

  return (
    <div className="flex flex-col gap-6">
      <ReportPageHeader
        heading={HEADING}
        subheading={SUBHEADING}
        exportReport="channels"
        actions={
          <DashboardDateRange
            value={resolved.key}
            from={resolved.from}
            to={resolved.to}
            defaultRange={DEFAULT_RANGE}
          />
        }
      />

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Card className="p-4">
          <div className="text-sm text-muted-foreground">Conversations</div>
          <div className="mt-1 text-2xl font-semibold">
            {report.totalConversations}
          </div>
        </Card>
        <Card className="p-4">
          <div className="text-sm text-muted-foreground">Messages</div>
          <div className="mt-1 text-2xl font-semibold">
            {report.totalMessages}
          </div>
        </Card>
        <Card className="p-4">
          <div className="text-sm text-muted-foreground">Active channels</div>
          <div className="mt-1 text-2xl font-semibold">{report.rows.length}</div>
        </Card>
        <Card className="p-4">
          <div className="text-sm text-muted-foreground">Top channel</div>
          <div className="mt-1 truncate text-2xl font-semibold">
            {top ? top.label : "—"}
          </div>
        </Card>
      </div>

      {report.rows.length === 0 ? (
        <Card className="p-5">
          <p className="text-sm text-muted-foreground">
            No conversations in this period.
          </p>
        </Card>
      ) : (
        <>
          <div className="grid gap-4 lg:grid-cols-2">
            <Card className="p-5">
              <div className="mb-3 flex items-baseline justify-between gap-3">
                <div className="text-sm font-medium">
                  Conversations by channel
                </div>
                <div className="text-xs text-muted-foreground">{periodHint}</div>
              </div>
              <ChannelVolumeChart rows={report.rows} />
            </Card>
            <Card className="p-5">
              <div className="mb-3 flex items-baseline justify-between gap-3">
                <div className="text-sm font-medium">Daily conversations</div>
                <div className="text-xs text-muted-foreground">{periodHint}</div>
              </div>
              <ChannelTrendChart
                channels={report.trendChannels}
                trend={report.trend}
              />
            </Card>
          </div>

          <Card className="overflow-x-auto p-0">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b text-left text-muted-foreground">
                  <th className="px-4 py-3 font-medium">Channel</th>
                  <th className="px-4 py-3 text-right font-medium">Conversations</th>
                  <th className="px-4 py-3 text-right font-medium">Share</th>
                  <th className="px-4 py-3 text-right font-medium">Customer msgs</th>
                  <th className="px-4 py-3 text-right font-medium">Replies</th>
                  <th className="px-4 py-3 text-right font-medium">Satisfied</th>
                  <th className="px-4 py-3 text-right font-medium">Avg first response</th>
                </tr>
              </thead>
              <tbody>
                {report.rows.map((r) => (
                  <tr key={r.key} className="border-b last:border-0">
                    <td className="px-4 py-3 font-medium">{r.label}</td>
                    <td className="px-4 py-3 text-right tabular-nums">{r.conversations}</td>
                    <td className="px-4 py-3 text-right tabular-nums">{r.sharePct}%</td>
                    <td className="px-4 py-3 text-right tabular-nums">{r.inboundMessages}</td>
                    <td className="px-4 py-3 text-right tabular-nums">{r.outboundMessages}</td>
                    <td className="px-4 py-3 text-right tabular-nums">
                      {r.satisfiedPct === null ? "—" : `${r.satisfiedPct}%`}
                    </td>
                    <td className="px-4 py-3 text-right tabular-nums">
                      {formatSeconds(r.avgResponseSeconds)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Card>
        </>
      )}
    </div>
  );
}
