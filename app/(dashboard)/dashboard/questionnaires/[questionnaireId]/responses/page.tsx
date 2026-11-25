import { redirect } from "next/navigation";

import { requireRoutePermission } from "@/lib/access/route-guard";

/** Responses now live in the questionnaire's Customers and Report tabs. */
export default async function QuestionnaireResponsesPage({
  params,
}: {
  params: Promise<{ questionnaireId: string }>;
}) {
  await requireRoutePermission("/dashboard/questionnaires");
  const { questionnaireId } = await params;

  redirect(`/dashboard/questionnaires/${questionnaireId}?tab=customers`);
}
