import { CampaignsList } from "@/components/dashboard/whatsapp-campaigns/campaigns-list";
import { getWaPageContext } from "@/lib/whatsapp-campaigns/queries";
import { getWaCampaigns } from "@/lib/whatsapp-campaigns/report-queries";

export const dynamic = "force-dynamic";

export default async function WhatsAppCampaignsPage() {
  const ctx = await getWaPageContext();
  if (!ctx.ok) return ctx.node;
  return <CampaignsList allItems={await getWaCampaigns(ctx.teamId)} />;
}
