import { ArrowRight, CheckCircle2, FileText, Send, Users } from "lucide-react";
import Link from "next/link";

import { WaPageHeader } from "@/components/dashboard/whatsapp-campaigns/page-header";
import { listWhatsAppConnections } from "@/lib/whatsapp-campaigns/connection";
import { countBroadcastsThisMonth, countWaContacts } from "@/lib/whatsapp-campaigns/plan";
import { getHubCounts, getWaPageContext } from "@/lib/whatsapp-campaigns/queries";

export const dynamic = "force-dynamic";

export default async function WhatsAppCampaignsOverviewPage() {
  const ctx = await getWaPageContext();
  if (!ctx.ok) return ctx.node;

  const [counts, contacts, broadcasts, connections] = await Promise.all([
    getHubCounts(ctx.teamId),
    countWaContacts(ctx.teamId),
    countBroadcastsThisMonth(ctx.teamId),
    listWhatsAppConnections(ctx.teamId),
  ]);
  const usable = connections.some((c) => c.usable);

  const steps = [
    {
      n: 1,
      icon: FileText,
      title: "Create a template",
      text: "Write the message once and send it to Meta for approval.",
      stat: `${counts.approvedTemplates} approved · ${counts.templates} total`,
      done: counts.approvedTemplates > 0,
      href: "/dashboard/marketing/whatsapp/templates",
      cta: "Open templates",
    },
    {
      n: 2,
      icon: Users,
      title: "Add your contacts",
      text: "Import a CSV. Only customers who agreed to receive marketing are sent anything.",
      stat: `${contacts.toLocaleString()} ${contacts === 1 ? "contact" : "contacts"}`,
      done: contacts > 0,
      href: "/dashboard/marketing/whatsapp/contacts",
      cta: "Open contacts",
    },
    {
      n: 3,
      icon: Send,
      title: "Send a campaign",
      text: "Pick a template and an audience, then send now or schedule it.",
      stat: `${broadcasts} sent or scheduled this month`,
      done: counts.campaigns > 0,
      href: "/dashboard/marketing/whatsapp/campaigns",
      cta: "Open campaigns",
    },
  ];

  return (
    <div className="mx-auto w-full max-w-5xl">
      <WaPageHeader
        title="WhatsApp Campaigns"
        description="Send promotions and announcements to customers who opted in. Three simple steps."
      />

      {!usable ? (
        <div className="mb-5 rounded-2xl border border-amber-500/40 bg-amber-500/10 p-4 text-sm">
          <b>WhatsApp isn&apos;t connected yet.</b>{" "}
          {connections[0]?.problem ?? "Connect your WhatsApp number under Integrations before you start."}
        </div>
      ) : null}

      <div className="grid gap-4 md:grid-cols-3">
        {steps.map((s) => (
          <div key={s.n} className="flex flex-col rounded-2xl border border-border bg-card p-5">
            <div className="mb-3 flex items-center justify-between">
              <span className={`flex size-8 items-center justify-center rounded-full text-sm font-bold ${s.done ? "bg-emerald-500 text-white" : "bg-[var(--accent-soft)] text-[var(--accent)]"}`}>
                {s.done ? <CheckCircle2 className="size-4" aria-hidden /> : s.n}
              </span>
              <s.icon className="size-5 text-muted-foreground" aria-hidden />
            </div>
            <h2 className="font-display text-base font-bold">{s.title}</h2>
            <p className="mt-1 flex-1 text-sm text-muted-foreground">{s.text}</p>
            <p className="mt-3 text-[13px] font-medium">{s.stat}</p>
            <Link href={s.href} className="btn-secondary mt-3 justify-center">
              {s.cta}
              <ArrowRight className="size-3.5" aria-hidden />
            </Link>
          </div>
        ))}
      </div>

      <p className="mt-6 text-[13px] text-muted-foreground">
        Meta charges for each marketing message to your own WhatsApp Business account, not to ReplyCleverly. Customers
        who reply STOP are removed from all future campaigns automatically. Replies appear in your normal inbox.
      </p>
    </div>
  );
}
