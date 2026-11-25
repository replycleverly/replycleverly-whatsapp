import { SchedulePageContent } from "@/components/dashboard/booking/schedule-page-content";
import { requireRoutePermission } from "@/lib/access/route-guard";

export default async function BookingSchedulePage() {
  await requireRoutePermission("/dashboard/booking/schedule");

  return <SchedulePageContent />;
}
