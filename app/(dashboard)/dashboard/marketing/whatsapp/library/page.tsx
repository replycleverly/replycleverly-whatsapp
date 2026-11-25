import { LibraryBrowser } from "@/components/dashboard/whatsapp-campaigns/library-browser";
import { getConnectionOptions, getWaPageContext } from "@/lib/whatsapp-campaigns/queries";

export const dynamic = "force-dynamic";

export default async function WhatsAppTemplateLibraryPage() {
  const ctx = await getWaPageContext();
  if (!ctx.ok) return ctx.node;

  const connections = await getConnectionOptions(ctx.teamId);
  const usable = connections.some((c) => c.usable);
  return <LibraryBrowser connected={usable} problem={usable ? null : (connections[0]?.problem ?? null)} />;
}
