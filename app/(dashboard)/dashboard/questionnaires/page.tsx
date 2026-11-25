import { QuestionnairesListContent } from "@/components/dashboard/questionnaires/questionnaires-list-content";
import { requireRoutePermission } from "@/lib/access/route-guard";

export default async function QuestionnairesPage() {
  await requireRoutePermission("/dashboard/questionnaires");

  return <QuestionnairesListContent />;
}
