import {
  getBookingActivityReport,
  parseBookingReportPeriod,
} from "@/lib/reports/booking-activity";
import { BookingActivity } from "@/components/dashboard/reports/booking-activity";
import { DashboardDateRange } from "@/components/dashboard/dashboard-date-range";
import {
  formatDashboardDay,
  resolveDashboardRange,
  type DashboardRangeKey,
} from "@/lib/dashboard/date-range";
import {
  guardReportPage,
  ReportPageHeader,
} from "@/components/dashboard/reports/report-page-guard";

// Same default as the other report pages.
const DEFAULT_RANGE: DashboardRangeKey = "30d";

const HEADING = "Booking Reports";
const SUBHEADING =
  "Bookings, cancellations and reschedules per team member or resource, grouped by day, week, month or year.";

export default async function BookingReportsPage({
  searchParams,
}: {
  searchParams: Promise<{
    period?: string | string[];
    range?: string;
    from?: string;
    to?: string;
  }>;
}) {
  const guard = await guardReportPage({
    route: "/dashboard/reports/bookings",
    featureKey: "smartBooking",
    heading: HEADING,
    subheading: SUBHEADING,
    lockedTitle: "Booking reports are not included in your plan",
    lockedBody:
      "See how many bookings, cancellations and reschedules each team member and resource handled, day by day through to year by year. Upgrade to unlock booking reports.",
  });
  if ("blocked" in guard) return guard.blocked;

  const params = await searchParams;
  const period = parseBookingReportPeriod(params.period);
  const resolved = resolveDashboardRange(
    params.range,
    params.from,
    params.to,
    DEFAULT_RANGE,
  );
  // The picker's days are counted in the business's zone, like the buckets.
  const lastDay = resolved.end ? new Date(resolved.end) : null;
  lastDay?.setDate(lastDay.getDate() - 1);
  const report = await getBookingActivityReport(guard.teamId, period, {
    from: formatDashboardDay(resolved.start),
    to: lastDay ? formatDashboardDay(lastDay) : null,
  });
  const periodHint =
    resolved.label.charAt(0).toUpperCase() + resolved.label.slice(1);

  return (
    <div className="flex flex-col gap-6">
      <ReportPageHeader
        heading={HEADING}
        subheading={SUBHEADING}
        exportReport="bookings"
        actions={
          <DashboardDateRange
            value={resolved.key}
            from={resolved.from}
            to={resolved.to}
            defaultRange={DEFAULT_RANGE}
          />
        }
      />
      <BookingActivity report={report} periodHint={periodHint} />
    </div>
  );
}
