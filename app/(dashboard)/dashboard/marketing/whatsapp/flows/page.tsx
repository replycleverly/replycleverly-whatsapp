import { FlowsList, type FlowListItem } from "@/components/dashboard/whatsapp-campaigns/flows-list";
import { getFlowsForTeam, readFlowForm } from "@/lib/whatsapp-campaigns/flow-queries";
import { getWaPageContext } from "@/lib/whatsapp-campaigns/queries";

export const dynamic = "force-dynamic";

export default async function WhatsAppFlowsPage() {
  const ctx = await getWaPageContext();
  if (!ctx.ok) return ctx.node;

  const rows = await getFlowsForTeam(ctx.teamId);
  const items: FlowListItem[] = rows.map((r) => ({
    id: r.id,
    name: r.name,
    category: r.category,
    status: r.status,
    questions: readFlowForm(r.form).fields.length,
    metaFlowId: r.metaFlowId,
    problems: Array.isArray(r.validationErrors) ? (r.validationErrors as unknown[]).map(String) : [],
    updatedAt: (r.updatedAt ?? r.createdAt).toISOString(),
  }));

  return <FlowsList items={items} />;
}
