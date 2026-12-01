import { JourneyWizard } from "@/components/dashboard/whatsapp-campaigns/journey-wizard";
import { getAutomation } from "@/lib/whatsapp-campaigns/automation-queries";
import { getTeamTags } from "@/lib/whatsapp-campaigns/audience";
import type { JourneyConfig } from "@/lib/whatsapp-campaigns/journey-config";
import { getApprovedTemplates, getCustomFieldNames, getWaPageContext } from "@/lib/whatsapp-campaigns/queries";

export const dynamic = "force-dynamic";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export default async function JourneyWizardPage({ searchParams }: { searchParams: Promise<{ id?: string }> }) {
  const ctx = await getWaPageContext();
  if (!ctx.ok) return ctx.node;

  const { id } = await searchParams;
  const [templates, customFields, lists, existing] = await Promise.all([
    getApprovedTemplates(ctx.teamId),
    getCustomFieldNames(ctx.teamId),
    getTeamTags(ctx.teamId),
    id && UUID_RE.test(id) ? getAutomation(ctx.teamId, id) : Promise.resolve(null),
  ]);
  const initial = existing && existing.kind === "journey" ? { id: existing.id, name: existing.name, config: existing.config as unknown as JourneyConfig } : null;
  return <JourneyWizard templates={templates} customFields={customFields} lists={lists} initial={initial} />;
}
