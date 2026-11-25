import { FlowBuilder } from "@/components/dashboard/whatsapp-campaigns/flow-builder";
import { getFlowForTeam, readFlowForm } from "@/lib/whatsapp-campaigns/flow-queries";
import { getConnectionOptions, getWaPageContext } from "@/lib/whatsapp-campaigns/queries";

export const dynamic = "force-dynamic";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export default async function FlowBuilderPage({ searchParams }: { searchParams: Promise<{ id?: string; copy?: string }> }) {
  const ctx = await getWaPageContext();
  if (!ctx.ok) return ctx.node;

  const { id, copy } = await searchParams;
  const connections = await getConnectionOptions(ctx.teamId);

  let initial = null;
  let startForm = null;
  if (id && UUID_RE.test(id)) {
    const row = await getFlowForTeam(ctx.teamId, id);
    if (row) {
      initial = {
        flowId: row.id,
        form: readFlowForm(row.form),
        status: row.status,
        problems: Array.isArray(row.validationErrors) ? (row.validationErrors as unknown[]).map(String) : [],
        previewUrl: row.previewUrl,
        connectionId: row.connectionId,
      };
    }
  } else if (copy && UUID_RE.test(copy)) {
    const row = await getFlowForTeam(ctx.teamId, copy);
    if (row) {
      const f = readFlowForm(row.form);
      startForm = { ...f, name: `${f.name} (copy)`.slice(0, 100) };
    }
  }

  return <FlowBuilder businessName={ctx.businessName} connections={connections} initial={initial} startForm={startForm} />;
}
