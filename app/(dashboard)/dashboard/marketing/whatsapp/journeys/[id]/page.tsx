import { notFound } from "next/navigation";

import { JourneyReportView } from "@/components/dashboard/whatsapp-campaigns/journey-report";
import { getJourneyReport } from "@/lib/whatsapp-campaigns/journey-queries";
import { getApprovedTemplates, getWaPageContext } from "@/lib/whatsapp-campaigns/queries";

export const dynamic = "force-dynamic";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export default async function JourneyReportPage({ params }: { params: Promise<{ id: string }> }) {
  const ctx = await getWaPageContext();
  if (!ctx.ok) return ctx.node;
  const { id } = await params;
  if (!UUID_RE.test(id)) notFound();
  const [report, templates] = await Promise.all([getJourneyReport(ctx.teamId, id), getApprovedTemplates(ctx.teamId)]);
  if (!report) notFound();
  return <JourneyReportView report={report} templateNames={Object.fromEntries(templates.map((t) => [t.id, t.name]))} />;
}
