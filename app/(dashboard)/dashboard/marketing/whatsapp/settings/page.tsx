import { WaSettingsView } from "@/components/dashboard/whatsapp-campaigns/settings-view";
import { getConnectionOptions, getWaPageContext } from "@/lib/whatsapp-campaigns/queries";
import { getAlertSettingsView } from "@/lib/whatsapp-campaigns/alert-actions";
import { getWaSettingsAction } from "@/lib/whatsapp-campaigns/settings-actions";
import { getWaSettings } from "@/lib/whatsapp-campaigns/unsubscribe-reply";

export const dynamic = "force-dynamic";

export default async function WhatsAppSettingsPage() {
  const ctx = await getWaPageContext();
  if (!ctx.ok) return ctx.node;

  const connections = await getConnectionOptions(ctx.teamId);
  const first = connections.find((c) => c.usable);
  const initial = first ? await getWaSettingsAction(first.id) : null;
  const [alerts, unsubscribe] = await Promise.all([getAlertSettingsView(ctx.teamId), getWaSettings(ctx.teamId)]);
  return (
    <WaSettingsView
      connections={connections}
      alerts={alerts}
      unsubscribe={{ unsubscribeReplyEnabled: unsubscribe.unsubscribeReplyEnabled, unsubscribeReplyText: unsubscribe.unsubscribeReplyText }}
      initial={initial ? ("error" in initial ? { error: initial.error } : { settings: initial.settings }) : null}
    />
  );
}
