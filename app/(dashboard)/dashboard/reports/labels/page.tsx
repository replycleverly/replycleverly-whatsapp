import { getLabelsReport } from "@/lib/reports/queries";
import { Card } from "@/components/ui/card";
import { DashboardDateRange } from "@/components/dashboard/dashboard-date-range";
import { LabelConversationsChart } from "@/components/dashboard/reports/label-conversations-chart";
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

const HEADING = "Label Reports";
const SUBHEADING = "How conversations break down across your labels.";

export default async function LabelReportsPage({
  searchParams,
}: {
  searchParams: Promise<{ range?: string; from?: string; to?: string }>;
}) {
  const guard = await guardReportPage({
    route: "/dashboard/reports/labels",
    featureKey: "labelReports",
    heading: HEADING,
    subheading: SUBHEADING,
    lockedTitle: "Label reports are not included in your plan",
    lockedBody:
      "See which topics drive your conversations with per-label volume and status breakdowns. Upgrade to unlock label reports.",
  });
  if ("blocked" in guard) return guard.blocked;

  const { range, from, to } = await searchParams;
  const resolved = resolveDashboardRange(range, from, to, DEFAULT_RANGE);
  // Conversations are counted by when they started (created_at).
  const report = await getLabelsReport(guard.teamId, {
    start: resolved.start,
    end: resolved.end,
  });
  const periodHint =
    resolved.label.charAt(0).toUpperCase() + resolved.label.slice(1);

  return (
    <div className="flex flex-col gap-6">
      <ReportPageHeader
        heading={HEADING}
        subheading={SUBHEADING}
        exportReport="labels"
        actions={
          <DashboardDateRange
            value={resolved.key}
            from={resolved.from}
            to={resolved.to}
            defaultRange={DEFAULT_RANGE}
          />
        }
      />

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-3">
        <Card className="p-4">
          <div className="text-sm text-muted-foreground">Labels</div>
          <div className="mt-1 text-2xl font-semibold">
            {report.rows.length}
          </div>
        </Card>
        <Card className="p-4">
          <div className="text-sm text-muted-foreground">Conversations</div>
          <div className="mt-1 text-2xl font-semibold">
            {report.totalConversations}
          </div>
        </Card>
        <Card className="p-4">
          <div className="text-sm text-muted-foreground">Unlabeled</div>
          <div className="mt-1 text-2xl font-semibold">{report.unlabeled}</div>
        </Card>
      </div>

      <Card className="p-5">
        <div className="mb-3 flex items-baseline justify-between gap-3">
          <div className="text-sm font-medium">Conversations by label</div>
          <div className="text-xs text-muted-foreground">{periodHint}</div>
        </div>
        {report.rows.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            No labels yet — create them in Settings → Labels, then apply them
            to conversations (or let the AI tag them).
          </p>
        ) : (
          <LabelConversationsChart rows={report.rows} />
        )}
      </Card>
    </div>
  );
}
