import { notFound } from "next/navigation";

import { CampaignReport } from "@/components/dashboard/whatsapp-campaigns/campaign-report";
import { getWaPageContext } from "@/lib/whatsapp-campaigns/queries";
import { getCampaignReport } from "@/lib/whatsapp-campaigns/report-queries";

export const dynamic = "force-dynamic";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export default async function WhatsAppCampaignReportPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ status?: string; page?: string }>;
}) {
  const ctx = await getWaPageContext();
  if (!ctx.ok) return ctx.node;

  const { id } = await params;
  if (!UUID_RE.test(id)) notFound();
  const sp = await searchParams;
  const data = await getCampaignReport(ctx.teamId, id, {
    status: sp.status,
    page: Math.max(1, Number.parseInt(sp.page ?? "1", 10) || 1),
  });
  if (!data) notFound();
  return <CampaignReport data={data} />;
}
