import { getConversationsStatisticsReport } from "@/lib/reports/queries";
import { ConversationsStatistics } from "@/components/dashboard/reports/conversations-statistics";
import { DashboardDateRange } from "@/components/dashboard/dashboard-date-range";
import {
  resolveDashboardRange,
  type DashboardRangeKey,
} from "@/lib/dashboard/date-range";
import {
  guardReportPage,
  ReportPageHeader,
} from "@/components/dashboard/reports/report-page-guard";

// Same default as the other report pages (and the old "Last month" tab).
const DEFAULT_RANGE: DashboardRangeKey = "30d";

const HEADING = "Conversation Reports";
const SUBHEADING =
  "Volume, ratings, and response times across channels and agents.";

export default async function ConversationReportsPage({
  searchParams,
}: {
  searchParams: Promise<{ range?: string; from?: string; to?: string }>;
}) {
  const guard = await guardReportPage({
    route: "/dashboard/reports/conversations",
    featureKey: "conversationReports",
    heading: HEADING,
    subheading: SUBHEADING,
    lockedTitle: "Conversation reports are not included in your plan",
    lockedBody:
      "See conversation volume, satisfaction, and first-response times per channel and agent. Upgrade to unlock conversation reports.",
  });
  if ("blocked" in guard) return guard.blocked;

  const { range, from, to } = await searchParams;
  const resolved = resolveDashboardRange(range, from, to, DEFAULT_RANGE);
  const report = await getConversationsStatisticsReport(guard.teamId, {
    start: resolved.start,
    end: resolved.end,
  });

  return (
    <div className="flex flex-col gap-6">
      <ReportPageHeader
        heading={HEADING}
        subheading={SUBHEADING}
        exportReport="conversations"
        actions={
          <DashboardDateRange
            value={resolved.key}
            from={resolved.from}
            to={resolved.to}
            defaultRange={DEFAULT_RANGE}
          />
        }
      />
      <ConversationsStatistics
        report={report}
        period={{
          key: resolved.key,
          startISO: resolved.start.toISOString(),
          endISO: (resolved.end ?? new Date()).toISOString(),
        }}
      />
    </div>
  );
}
