import { QuestionnaireBuilder } from "@/components/dashboard/questionnaires/questionnaire-builder";
import { requireRoutePermission } from "@/lib/access/route-guard";

export default async function QuestionnaireEditorPage({
  params,
}: {
  params: Promise<{ questionnaireId: string }>;
}) {
  await requireRoutePermission("/dashboard/questionnaires");
  const { questionnaireId } = await params;

  return <QuestionnaireBuilder questionnaireId={questionnaireId} />;
}
