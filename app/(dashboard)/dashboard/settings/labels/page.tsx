import { LabelsPageContent } from "@/components/dashboard/labels/labels-page-content";
import { requireRoutePermission } from "@/lib/access/route-guard";

export default async function LabelsSettingsPage() {
  await requireRoutePermission("/dashboard/settings/labels");

  return <LabelsPageContent />;
}
