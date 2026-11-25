import { ContactsView } from "@/components/dashboard/whatsapp-campaigns/contacts-view";
import { getTeamTags } from "@/lib/whatsapp-campaigns/audience";
import { getWaContacts } from "@/lib/whatsapp-campaigns/contact-queries";
import { getWaPageContext } from "@/lib/whatsapp-campaigns/queries";

export const dynamic = "force-dynamic";

type SP = { q?: string; tag?: string; status?: string; page?: string };

export default async function WhatsAppContactsPage({ searchParams }: { searchParams: Promise<SP> }) {
  const ctx = await getWaPageContext();
  if (!ctx.ok) return ctx.node;

  const sp = await searchParams;
  const status = ["opted_in", "opted_out", "unknown"].includes(sp.status ?? "")
    ? (sp.status as "opted_in" | "opted_out" | "unknown")
    : undefined;
  const page = Math.max(1, Number.parseInt(sp.page ?? "1", 10) || 1);

  const [data, tags] = await Promise.all([
    getWaContacts(ctx.teamId, { q: sp.q, tag: sp.tag, status, page }),
    getTeamTags(ctx.teamId),
  ]);

  return (
    <ContactsView
      rows={data.rows.map((r) => ({
        ...r,
        tags: r.tags ?? [],
        optInAt: r.optInAt?.toISOString() ?? null,
        optedOutAt: r.optedOutAt?.toISOString() ?? null,
      }))}
      total={data.total}
      page={data.page}
      pages={data.pages}
      counts={data.counts}
      tags={tags}
      filters={{ q: sp.q ?? "", tag: sp.tag ?? "", status: status ?? "" }}
    />
  );
}
