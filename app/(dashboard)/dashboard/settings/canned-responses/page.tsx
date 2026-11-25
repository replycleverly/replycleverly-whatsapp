import { CannedResponsesPageContent } from "@/components/dashboard/canned-responses/canned-responses-page-content";
import { requireRoutePermission } from "@/lib/access/route-guard";

export default async function CannedResponsesSettingsPage() {
  await requireRoutePermission("/dashboard/settings/canned-responses");

  return <CannedResponsesPageContent />;
}
