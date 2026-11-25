import { AutomationsView } from "@/components/dashboard/whatsapp-campaigns/automations-view";
import { getAutomations } from "@/lib/whatsapp-campaigns/automation-queries";
import { getWaPageContext } from "@/lib/whatsapp-campaigns/queries";
import { getWaSettings } from "@/lib/whatsapp-campaigns/unsubscribe-reply";

export const dynamic = "force-dynamic";

export default async function WhatsAppAutomationsPage() {
  const ctx = await getWaPageContext();
  if (!ctx.ok) return ctx.node;
  const [items, settings] = await Promise.all([getAutomations(ctx.teamId), getWaSettings(ctx.teamId)]);
  return <AutomationsView items={items} settings={settings} />;
}
