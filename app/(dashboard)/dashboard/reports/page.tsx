import Link from "next/link";
import { ArrowRight, ThumbsDown, ThumbsUp } from "lucide-react";

import {
  getCsatReport,
  getDashboardReport,
  getMessageFeedbackReport,
} from "@/lib/reports/queries";
import { Card } from "@/components/ui/card";
import { DashboardDateRange } from "@/components/dashboard/dashboard-date-range";
import { TicketsStatusChart } from "@/components/dashboard/reports/tickets-status-chart";
import {
  resolveDashboardRange,
  type DashboardRangeKey,
} from "@/lib/dashboard/date-range";
import {
  guardReportPage,
  ReportPageHeader,
} from "@/components/dashboard/reports/report-page-guard";
import {
  UpgradeBadge,
  UPGRADE_HREF,
} from "@/components/dashboard/integrations/plan-lock";
import type { FeatureKey } from "@/lib/plans/entitlements";

// Same default as Agent Reports, so moving between the two keeps the window.
const DEFAULT_RANGE: DashboardRangeKey = "30d";

const HEADING = "Reports";
const SUBHEADING =
  "A snapshot across conversations, tickets, reviews and campaigns.";

function Stat({ label, value }: { label: string; value: string | number }) {
  return (
    <Card className="p-4">
      <div className="text-sm text-muted-foreground">{label}</div>
      <div className="mt-1 text-2xl font-semibold">{value}</div>
    </Card>
  );
}

const DETAIL_REPORTS: {
  href: string;
  title: string;
  body: string;
  featureKey: FeatureKey;
}[] = [
  {
    href: "/dashboard/reports/conversations",
    title: "Conversations",
    body: "Volume, ratings, and response times per channel and agent.",
    featureKey: "conversationReports",
  },
  {
    href: "/dashboard/reports/agents",
    title: "Agents",
    body: "Open workload, availability, and per-agent counts.",
    featureKey: "inboxReports",
  },
  {
    href: "/dashboard/reports/labels",
    title: "Labels",
    body: "How conversations break down across your labels.",
    featureKey: "labelReports",
  },
  {
    href: "/dashboard/reports/bookings",
    title: "Bookings",
    body: "Bookings, cancellations and reschedules per person, day to year.",
    featureKey: "smartBooking",
  },
  {
    href: "/dashboard/reports/csat",
    title: "CSAT",
    body: "Satisfaction scores collected after resolved chats.",
    featureKey: "csatReports",
  },
  {
    href: "/dashboard/reports/feedback",
    title: "Message Feedback",
    body: "Which AI replies customers marked helpful or unhelpful.",
    featureKey: "messageFeedbackReports",
  },
];

export default async function ReportsPage({
  searchParams,
}: {
  searchParams: Promise<{ range?: string; from?: string; to?: string }>;
}) {
  // Gated on csatReports, which every plan (Free included) holds — the
  // overview itself is always reachable and narrows its own content below to
  // whatever the plan actually includes.
  const guard = await guardReportPage({
    route: "/dashboard/reports",
    featureKey: "csatReports",
    heading: HEADING,
    subheading: SUBHEADING,
    lockedTitle: "Reports are not included in your plan",
    lockedBody:
      "Conversation, agent, label and CSAT reports unlock on a higher plan. Upgrade to see analytics across your business.",
  });
  if ("blocked" in guard) return guard.blocked;

  // Free accounts get the two always-included reports (CSAT + message
  // feedback); the business-wide counts and the ticket breakdown are part of
  // the paid conversation reports.
  const showBusinessStats = guard.features.conversationReports;

  const { range, from, to } = await searchParams;
  const resolved = resolveDashboardRange(range, from, to, DEFAULT_RANGE);
  const period = { start: resolved.start, end: resolved.end };
  const periodHint =
    resolved.label.charAt(0).toUpperCase() + resolved.label.slice(1);

  const [businessReport, csat, feedback] = await Promise.all([
    showBusinessStats ? getDashboardReport(guard.teamId, period) : null,
    getCsatReport(guard.teamId, period),
    getMessageFeedbackReport(guard.teamId, period),
  ]);

  return (
    <div className="flex flex-col gap-6">
      <ReportPageHeader
        heading={HEADING}
        subheading={SUBHEADING}
        exportReport="overview"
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
        {businessReport ? (
          <>
            <Stat label="Contacts" value={businessReport.contacts} />
            <Stat label="Conversations" value={businessReport.conversations} />
            <Stat label="Open tickets" value={businessReport.openTickets} />
            <Stat
              label="Resolved tickets"
              value={businessReport.resolvedTickets}
            />
            <Stat label="Reviews" value={businessReport.totalReviews} />
            <Stat
              label="Avg rating"
              value={businessReport.averageRating.toFixed(1)}
            />
            <Stat label="Campaigns" value={businessReport.campaigns} />
            <Stat
              label="CSAT"
              value={csat.total > 0 ? `${csat.average.toFixed(1)} / 5` : "—"}
            />
          </>
        ) : (
          <>
            <Stat label="Ratings received" value={csat.total} />
            <Stat
              label="Average score"
              value={csat.total > 0 ? `${csat.average.toFixed(1)} / 5` : "—"}
            />
            <Stat label="Replies rated" value={feedback.total} />
            <Stat
              label="Helpful rate"
              value={feedback.total > 0 ? `${feedback.positivePct}%` : "—"}
            />
          </>
        )}
      </div>

      {businessReport ? (
        <Card className="p-5">
          <div className="mb-3 flex items-baseline justify-between gap-3">
            <div className="text-sm font-medium">Tickets by status</div>
            <div className="text-xs text-muted-foreground">{periodHint}</div>
          </div>
          {businessReport.ticketsByStatus.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              No tickets created in this period.
            </p>
          ) : (
            <TicketsStatusChart rows={businessReport.ticketsByStatus} />
          )}
        </Card>
      ) : (
        <Card className="p-5">
          <div className="mb-3 flex items-baseline justify-between gap-3">
            <div className="text-sm font-medium">
              How your AI replies are landing
            </div>
            <div className="text-xs text-muted-foreground">{periodHint}</div>
          </div>
          {feedback.total === 0 ? (
            <p className="text-sm text-muted-foreground">
              No feedback yet — turn on &ldquo;Show like / dislike on AI
              replies&rdquo; in AI Agent → Data Collection so customers can rate
              each answer.
            </p>
          ) : (
            <div className="flex items-center gap-6">
              <div className="flex items-center gap-2 text-sm text-emerald-600">
                <ThumbsUp className="size-4" aria-hidden />
                <span className="text-lg font-semibold">{feedback.up}</span>
                helpful
              </div>
              <div className="flex items-center gap-2 text-sm text-destructive">
                <ThumbsDown className="size-4" aria-hidden />
                <span className="text-lg font-semibold">{feedback.down}</span>
                not helpful
              </div>
              <div className="h-2 flex-1 overflow-hidden rounded-full bg-muted">
                <div
                  className="h-full rounded-full bg-emerald-500"
                  style={{ width: `${feedback.positivePct}%` }}
                />
              </div>
            </div>
          )}
        </Card>
      )}

      {/* Detailed reports live on their own pages (also in the sidebar). The
          ones the plan doesn't include point at the upgrade instead. */}
      <div className="grid gap-3 sm:grid-cols-2">
        {DETAIL_REPORTS.map((report) => {
          const included = guard.features[report.featureKey];
          return (
            <Link
              key={report.href}
              href={included ? report.href : UPGRADE_HREF}
              className="group rounded-xl border border-border bg-card p-4 transition-colors hover:bg-surface-hover"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-sm font-semibold text-foreground">
                  {report.title}
                </span>
                {included ? (
                  <ArrowRight
                    className="size-4 text-muted-foreground transition-transform group-hover:translate-x-0.5"
                    aria-hidden
                  />
                ) : (
                  <UpgradeBadge />
                )}
              </div>
              <p className="mt-1 text-sm text-muted-foreground">
                {report.body}
              </p>
            </Link>
          );
        })}
      </div>
    </div>
  );
}
