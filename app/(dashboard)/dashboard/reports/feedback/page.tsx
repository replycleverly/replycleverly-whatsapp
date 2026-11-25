import Link from "next/link";
import { ThumbsDown, ThumbsUp } from "lucide-react";

import { getMessageFeedbackReport } from "@/lib/reports/queries";
import { Card } from "@/components/ui/card";
import { DashboardDateRange } from "@/components/dashboard/dashboard-date-range";
import { FeedbackChannelChart } from "@/components/dashboard/reports/feedback-channel-chart";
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

const HEADING = "Message Feedback";
const SUBHEADING =
  "Which AI replies customers marked helpful with the like / dislike buttons.";

function formatDate(iso: string): string {
  return new Date(iso).toLocaleDateString(undefined, {
    day: "numeric",
    month: "short",
    year: "numeric",
  });
}

export default async function MessageFeedbackReportsPage({
  searchParams,
}: {
  searchParams: Promise<{ range?: string; from?: string; to?: string }>;
}) {
  const guard = await guardReportPage({
    route: "/dashboard/reports/feedback",
    featureKey: "messageFeedbackReports",
    heading: HEADING,
    subheading: SUBHEADING,
    lockedTitle: "Message feedback is not included in your plan",
    lockedBody:
      "See which individual AI replies customers rated helpful or unhelpful. Upgrade to unlock message feedback.",
  });
  if ("blocked" in guard) return guard.blocked;

  const { range, from, to } = await searchParams;
  const resolved = resolveDashboardRange(range, from, to, DEFAULT_RANGE);
  // Feedback is counted by when the rated reply was sent.
  const report = await getMessageFeedbackReport(guard.teamId, {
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
        exportReport="feedback"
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
          <div className="text-sm text-muted-foreground">Replies rated</div>
          <div className="mt-1 text-2xl font-semibold">{report.total}</div>
        </Card>
        <Card className="p-4">
          <div className="text-sm text-muted-foreground">Helpful</div>
          <div className="mt-1 flex items-center gap-1.5 text-2xl font-semibold text-emerald-600">
            <ThumbsUp className="size-4" aria-hidden />
            {report.up}
          </div>
        </Card>
        <Card className="p-4">
          <div className="text-sm text-muted-foreground">Not helpful</div>
          <div className="mt-1 flex items-center gap-1.5 text-2xl font-semibold text-destructive">
            <ThumbsDown className="size-4" aria-hidden />
            {report.down}
          </div>
        </Card>
        <Card className="p-4">
          <div className="text-sm text-muted-foreground">Helpful rate</div>
          <div className="mt-1 text-2xl font-semibold">
            {report.total > 0 ? `${report.positivePct}%` : "—"}
          </div>
        </Card>
      </div>

      <Card className="p-5">
        <div className="mb-3 flex items-baseline justify-between gap-3">
          <div className="text-sm font-medium">Feedback by channel</div>
          <div className="text-xs text-muted-foreground">{periodHint}</div>
        </div>
        {report.total === 0 ? (
          <p className="text-sm text-muted-foreground">
            No feedback in this period. If customers can&rsquo;t rate replies
            yet, turn on &ldquo;Show like / dislike on AI replies&rdquo; in AI
            Agent → Data Collection.
          </p>
        ) : (
          <FeedbackChannelChart rows={report.byChannel} />
        )}
      </Card>

      {report.recentUnhelpful.length > 0 ? (
        <Card className="p-5">
          <div className="mb-1 text-sm font-medium">
            Recent unhelpful replies
          </div>
          <p className="mb-3 text-sm text-muted-foreground">
            The answers customers marked 👎. Add the missing information to your
            knowledge base so the AI gets them right next time —{" "}
            <Link
              href="/dashboard/conversations/all?view=all"
              className="font-medium text-[var(--accent)] underline-offset-2 hover:underline"
            >
              open the inbox
            </Link>{" "}
            to see them in context.
          </p>
          <div className="flex flex-col divide-y divide-border">
            {report.recentUnhelpful.map((row) => (
              <div
                key={row.messageId}
                className="flex flex-col gap-1 py-3 first:pt-0 last:pb-0"
              >
                <div className="flex items-center gap-2 text-xs text-muted-foreground">
                  <span>{row.channelLabel}</span>
                  <span aria-hidden>·</span>
                  <span>{formatDate(row.createdAtISO)}</span>
                </div>
                <p className="text-sm text-foreground">{row.excerpt}</p>
              </div>
            ))}
          </div>
        </Card>
      ) : null}
    </div>
  );
}
