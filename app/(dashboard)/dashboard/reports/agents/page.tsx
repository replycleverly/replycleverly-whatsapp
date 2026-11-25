import { getReportsAgentStats } from "@/lib/reports/queries";
import { AgentStats } from "@/components/dashboard/reports/agent-stats";
import { DashboardDateRange } from "@/components/dashboard/dashboard-date-range";
import {
  resolveDashboardRange,
  type DashboardRangeKey,
} from "@/lib/dashboard/date-range";
import {
  guardReportPage,
  ReportPageHeader,
} from "@/components/dashboard/reports/report-page-guard";

const HEADING = "Agent Reports";
const SUBHEADING =
  "Open workload, availability, and per-agent conversation counts.";

// Wide enough that chats still open from earlier in the week stay visible by
// default, while keeping the conversation scan bounded.
const DEFAULT_RANGE: DashboardRangeKey = "30d";

export default async function AgentReportsPage({
  searchParams,
}: {
  searchParams: Promise<{ range?: string; from?: string; to?: string }>;
}) {
  const guard = await guardReportPage({
    route: "/dashboard/reports/agents",
    featureKey: "inboxReports",
    heading: HEADING,
    subheading: SUBHEADING,
    lockedTitle: "Agent reports are not included in your plan",
    lockedBody:
      "Track each agent's open and unattended conversations and who's online right now. Upgrade to unlock agent reports.",
  });
  if ("blocked" in guard) return guard.blocked;

  const { range, from, to } = await searchParams;
  const resolved = resolveDashboardRange(range, from, to, DEFAULT_RANGE);
  const report = await getReportsAgentStats(guard.teamId, {
    start: resolved.start,
    end: resolved.end,
  });

  return (
    <div className="flex flex-col gap-6">
      <ReportPageHeader
        heading={HEADING}
        subheading={SUBHEADING}
        exportReport="agents"
        actions={
          <DashboardDateRange
            value={resolved.key}
            from={resolved.from}
            to={resolved.to}
            defaultRange={DEFAULT_RANGE}
          />
        }
      />
      <AgentStats report={report} periodLabel={resolved.label} />
    </div>
  );
}
