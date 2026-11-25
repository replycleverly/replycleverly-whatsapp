import { getCsatReport } from "@/lib/reports/queries";
import { Card } from "@/components/ui/card";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { DashboardDateRange } from "@/components/dashboard/dashboard-date-range";
import { CsatChannelFilter } from "@/components/dashboard/reports/csat-channel-filter";
import { CsatChannelTrendChart } from "@/components/dashboard/reports/csat-channel-trend-chart";
import { CsatDistributionChart } from "@/components/dashboard/reports/csat-distribution-chart";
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

const HEADING = "CSAT Reports";
const SUBHEADING =
  "Customer satisfaction ratings collected after resolved chats.";

export default async function CsatReportsPage({
  searchParams,
}: {
  searchParams: Promise<{
    range?: string;
    from?: string;
    to?: string;
    channel?: string;
  }>;
}) {
  const guard = await guardReportPage({
    route: "/dashboard/reports/csat",
    featureKey: "csatReports",
    heading: HEADING,
    subheading: SUBHEADING,
    lockedTitle: "CSAT reports are not included in your plan",
    lockedBody:
      "Measure customer satisfaction with post-chat ratings, averages, and score distributions. Upgrade to unlock CSAT reports.",
  });
  if ("blocked" in guard) return guard.blocked;

  const { range, from, to, channel } = await searchParams;
  const resolved = resolveDashboardRange(range, from, to, DEFAULT_RANGE);
  // Ratings are counted by when they were given (csat_rated_at).
  const csat = await getCsatReport(
    guard.teamId,
    { start: resolved.start, end: resolved.end },
    channel,
  );
  // A stale or hand-typed ?channel= that has no ratings falls back to "all"
  // in the picker, while the numbers honestly show zero for it.
  const activeChannel =
    channel && csat.byChannel.some((c) => c.key === channel) ? channel : null;
  const periodHint =
    resolved.label.charAt(0).toUpperCase() + resolved.label.slice(1);
  const satisfied = csat.distribution
    .filter((d) => d.score >= 4)
    .reduce((a, d) => a + d.count, 0);
  const satisfactionPct =
    csat.total > 0 ? Math.round((satisfied / csat.total) * 100) : 0;

  return (
    <div className="flex flex-col gap-6">
      <ReportPageHeader
        heading={HEADING}
        subheading={SUBHEADING}
        exportReport="csat"
        actions={
          <>
            <CsatChannelFilter
              value={activeChannel}
              channels={csat.byChannel.map((c) => ({
                key: c.key,
                label: c.label,
              }))}
            />
            <DashboardDateRange
              value={resolved.key}
              from={resolved.from}
              to={resolved.to}
              defaultRange={DEFAULT_RANGE}
            />
          </>
        }
      />

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-3">
        <Card className="p-4">
          <div className="text-sm text-muted-foreground">Ratings received</div>
          <div className="mt-1 text-2xl font-semibold">{csat.total}</div>
        </Card>
        <Card className="p-4">
          <div className="text-sm text-muted-foreground">Average score</div>
          <div className="mt-1 text-2xl font-semibold">
            {csat.total > 0 ? `${csat.average.toFixed(1)} / 5` : "—"}
          </div>
        </Card>
        <Card className="p-4">
          <div className="text-sm text-muted-foreground">
            Satisfaction (4★+)
          </div>
          <div className="mt-1 text-2xl font-semibold">
            {csat.total > 0 ? `${satisfactionPct}%` : "—"}
          </div>
        </Card>
      </div>

      <Card className="p-5">
        <div className="mb-3 flex items-baseline justify-between gap-3">
          <div className="text-sm font-medium">Score distribution</div>
          <div className="text-xs text-muted-foreground">{periodHint}</div>
        </div>
        {csat.total === 0 ? (
          <p className="text-sm text-muted-foreground">
            No ratings in this period — CSAT requests are sent automatically
            after a chat is resolved.
          </p>
        ) : (
          <CsatDistributionChart distribution={csat.distribution} />
        )}
      </Card>

      {csat.total > 0 && (
        <Card className="p-5">
          <div className="mb-3 flex items-baseline justify-between gap-3">
            <div className="text-sm font-medium">Average score by channel</div>
            <div className="text-xs text-muted-foreground">{periodHint}</div>
          </div>
          <CsatChannelTrendChart
            channels={csat.byChannel.map((c) => ({
              key: c.key,
              label: c.label,
            }))}
            trend={csat.trend}
          />
        </Card>
      )}

      {csat.total > 0 && (
        <Card className="p-5">
          <div className="mb-3 flex items-baseline justify-between gap-3">
            <div className="text-sm font-medium">By channel</div>
            <div className="text-xs text-muted-foreground">{periodHint}</div>
          </div>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Channel</TableHead>
                <TableHead className="text-right">Ratings</TableHead>
                <TableHead className="text-right">Average</TableHead>
                <TableHead className="text-right">Satisfaction (4★+)</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {csat.byChannel.map((c) => (
                <TableRow key={c.key}>
                  <TableCell className="font-medium">{c.label}</TableCell>
                  <TableCell className="text-right">{c.total}</TableCell>
                  <TableCell className="text-right">
                    {c.average.toFixed(1)} / 5
                  </TableCell>
                  <TableCell className="text-right">
                    {c.satisfiedPct}%
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </Card>
      )}
    </div>
  );
}
