import { TemplateBuilder } from "@/components/dashboard/whatsapp-campaigns/template-builder";
import {
  getConnectionOptions,
  getTemplateForTeam,
  getWaPageContext,
} from "@/lib/whatsapp-campaigns/queries";
import { toFormPayload } from "@/lib/whatsapp-campaigns/form-payload";
import { starterForm } from "@/lib/whatsapp-campaigns/starters";
import { isBuildableType, type WaTemplateType } from "@/lib/whatsapp-campaigns/template-types";

export const dynamic = "force-dynamic";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export default async function TemplateWizardPage({
  searchParams,
}: {
  searchParams: Promise<{ id?: string; starter?: string; lang?: string; type?: string; flow?: string }>;
}) {
  const ctx = await getWaPageContext();
  if (!ctx.ok) return ctx.node;

  const { id, starter, lang, type, flow } = await searchParams;
  const initialType = (!id && !starter && type && isBuildableType(type) ? (type as WaTemplateType) : null);
  const connections = await getConnectionOptions(ctx.teamId);

  let initial = null;
  if (id && UUID_RE.test(id)) {
    const row = await getTemplateForTeam(ctx.teamId, id);
    if (row) initial = { templateId: row.id, ...toFormPayload(row) };
  }

  // Click tracking needs this app's public https origin (WA_LINK_BASE_URL, else the app URL).
  const linkBase = (process.env.WA_LINK_BASE_URL || process.env.NEXT_PUBLIC_APP_URL || "").trim().replace(/\/+$/, "");

  return (
    <TemplateBuilder
      initialType={initialType}
      initialFlowId={flow ?? null}
      connections={connections}
      businessName={ctx.businessName}
      linkBase={linkBase}
      starter={!id && starter ? starterForm(starter, lang ?? "en") : null}
      initial={initial}
    />
  );
}
