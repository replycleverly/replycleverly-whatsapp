import { AutomationsView } from "@/components/dashboard/whatsapp-campaigns/automations-view";
import { getAutomations } from "@/lib/whatsapp-campaigns/automation-queries";
import { getWaPageContext } from "@/lib/whatsapp-campaigns/queries";

export const dynamic = "force-dynamic";

export default async function WhatsAppAutomationsPage() {
  const ctx = await getWaPageContext();
  if (!ctx.ok) return ctx.node;
  return <AutomationsView items={await getAutomations(ctx.teamId)} />;
}
