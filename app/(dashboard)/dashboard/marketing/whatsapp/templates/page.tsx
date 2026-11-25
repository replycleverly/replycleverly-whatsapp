import { TemplatesList } from "@/components/dashboard/whatsapp-campaigns/templates-list";
import { getTemplateUsage, getTemplatesForTeam, getWaPageContext } from "@/lib/whatsapp-campaigns/queries";

export const dynamic = "force-dynamic";

export default async function WhatsAppTemplatesPage() {
  const ctx = await getWaPageContext();
  if (!ctx.ok) return ctx.node;

  const [rows, usage] = await Promise.all([getTemplatesForTeam(ctx.teamId), getTemplateUsage(ctx.teamId)]);
  return (
    <TemplatesList
      items={rows.map((r) => ({
        id: r.id,
        name: r.name,
        category: r.category,
        language: r.language,
        status: r.status,
        rejectionReason: r.rejectionReason,
        components: r.components,
        updatedAt: (r.updatedAt ?? r.createdAt)?.toISOString() ?? null,
        usedIn: usage.get(r.id) ?? 0,
        isFavorite: r.isFavorite,
      }))}
    />
  );
}
