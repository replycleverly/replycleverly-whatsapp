import { AppointmentsSettingsContent } from "@/components/dashboard/booking/appointments-settings-content";
import { requireRoutePermission } from "@/lib/access/route-guard";

export default async function AppointmentsSettingsPage() {
  await requireRoutePermission("/dashboard/settings/appointments");

  return <AppointmentsSettingsContent />;
}
