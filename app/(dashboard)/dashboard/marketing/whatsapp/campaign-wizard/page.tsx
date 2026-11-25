import { CampaignWizard } from "@/components/dashboard/whatsapp-campaigns/campaign-wizard";
import { isRetargetSegment } from "@/lib/whatsapp-campaigns/engine";
import { defaultLinkMapping, type WaTemplateForm } from "@/lib/whatsapp-campaigns/template-schema";
import { getTemplatesForTeam, getWaPageContext } from "@/lib/whatsapp-campaigns/queries";
import { getWaCampaigns } from "@/lib/whatsapp-campaigns/report-queries";

export const dynamic = "force-dynamic";

export default async function CampaignWizardPage({
  searchParams,
}: {
  searchParams: Promise<{ template?: string; retarget?: string; segment?: string }>;
}) {
  const ctx = await getWaPageContext();
  if (!ctx.ok) return ctx.node;

  const [templates, sp, campaigns] = await Promise.all([
    getTemplatesForTeam(ctx.teamId),
    searchParams,
    getWaCampaigns(ctx.teamId),
  ]);
  // Only campaigns that actually went out (or started) can be re-targeted.
  const past = campaigns
    .filter((c) => ["SENT", "SENDING", "PAUSED", "FAILED"].includes(c.status) && Number(c.stats.total ?? 0) > 0)
    .map((c) => ({ id: c.id, name: c.name, when: new Date(c.startedAt ?? c.createdAt).toLocaleDateString(), recipients: Number(c.stats.total ?? 0) }));
  const wanted = past.find((c) => c.id === sp.retarget);
  const approved = templates
    .filter((t) => t.status === "APPROVED")
    .map((t) => ({ id: t.id, name: t.name, language: t.language, category: t.category, components: t.components, connectionId: t.connectionId, defaultLinks: defaultLinkMapping(t.form as WaTemplateForm | null) }));

  return (
    <CampaignWizard
      templates={approved}
      businessName={ctx.businessName}
      initialTemplateId={approved.some((t) => t.id === sp.template) ? sp.template : null}
      pastCampaigns={past}
      initialRetarget={wanted ? { campaignId: wanted.id, segment: isRetargetSegment(sp.segment) ? sp.segment : "not_read" } : null}
    />
  );
}
