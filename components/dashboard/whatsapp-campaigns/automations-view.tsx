"use client";

import { Cake, Eye, GitBranch, Layers, Pause, Pencil, Play, Plus, Trash2 } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { toast } from "sonner";

import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Badge } from "@/components/ui/badge";
import { Textarea } from "@/components/ui/textarea";
import { deleteAutomationAction, saveWaSettingsAction, setAutomationStatusAction } from "@/lib/whatsapp-campaigns/automation-actions";
import type { AutomationListItem } from "@/lib/whatsapp-campaigns/automation-queries";
import { describeDelay, type DripConfig, type ReminderConfig } from "@/lib/whatsapp-campaigns/automation-config";
import { MAX_CUSTOM_REPLY, UNSUBSCRIBE_REPLIES } from "@/lib/whatsapp-campaigns/unsubscribe";
import { pct } from "@/lib/whatsapp-campaigns/engine";
import { countSends, type JourneyConfig } from "@/lib/whatsapp-campaigns/journey-config";
import { cn } from "@/lib/utils";

import { WaPageHeader } from "./page-header";

const STATUS: Record<string, [string, string]> = {
  draft: ["Draft", "bg-muted text-muted-foreground"],
  active: ["On", "bg-emerald-500/15 text-emerald-700 dark:text-emerald-400"],
  paused: ["Paused", "bg-orange-500/15 text-orange-700 dark:text-orange-400"],
};

function describe(a: AutomationListItem): string {
  if (a.kind === "reminder") {
    const c = a.config as unknown as ReminderConfig;
    const when = c.daysBefore === 0 ? "on" : `${c.daysBefore} day(s) before`;
    return `${when} “${c.dateField}” · ${c.sendTime} ${c.timezone} · ${c.repeat === "yearly" ? "every year" : "once"}`;
  }
  if (a.kind === "journey") {
    const c = a.config as unknown as JourneyConfig;
    const sends = countSends(c.steps ?? []);
    return `When added to “${c.tag}” · ${sends} message${sends === 1 ? "" : "s"} · branches on what customers do`;
  }
  const c = a.config as unknown as DripConfig;
  const steps = c.steps ?? [];
  return `When added to “${c.tag}” · ${steps.length} message${steps.length === 1 ? "" : "s"}${steps.length > 1 ? ` (${steps.slice(1).map((s) => describeDelay(s.delayHours)).join(", ")} apart)` : ""}`;
}

/** A section title with its own "new" button, so another one can be added once the list has items. */
function SectionHeader({ icon, title, href, label, showAdd }: { icon: React.ReactNode; title: string; href: string; label: string; showAdd: boolean }) {
  return (
    <div className="mb-3 flex items-center justify-between gap-3">
      <h2 className="flex items-center gap-2 font-display text-base font-bold">{icon} {title}</h2>
      {showAdd ? <Link href={href} className="btn-secondary !px-3 !py-1.5 text-[13px]"><Plus className="size-3.5" aria-hidden /> {label}</Link> : null}
    </div>
  );
}

export function AutomationsView({
  items,
  settings,
}: {
  items: AutomationListItem[];
  settings: { unsubscribeReplyEnabled: boolean; unsubscribeReplyText: string | null };
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [toDelete, setToDelete] = useState<AutomationListItem | null>(null);
  const [enabled, setEnabled] = useState(settings.unsubscribeReplyEnabled);
  const [text, setText] = useState(settings.unsubscribeReplyText ?? "");

  const run = (fn: () => Promise<{ error: string } | { success: true }>, ok: string) =>
    startTransition(async () => {
      const r = await fn();
      if ("error" in r) toast.error(r.error);
      else toast.success(ok);
      router.refresh();
    });

  const reminders = items.filter((i) => i.kind === "reminder");
  const drips = items.filter((i) => i.kind === "drip");
  const journeys = items.filter((i) => i.kind === "journey");

  const Card = ({ a }: { a: AutomationListItem }) => {
    const [label, cls] = STATUS[a.status];
    const wizard = a.kind === "reminder" ? "reminder-wizard" : a.kind === "journey" ? "journey-wizard" : "drip-wizard";
    return (
      <div className="wa-card border border-border p-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <h3 className="truncate font-display text-[15px] font-bold">{a.name}</h3>
              <Badge variant="outline" className={cn("border-0", cls)}>{label}</Badge>
            </div>
            <p className="mt-0.5 text-[13px] text-muted-foreground">{describe(a)}</p>
          </div>
          <div className="flex shrink-0 flex-wrap gap-1.5">
            {a.status === "active" ? (
              <button type="button" className="btn-secondary" disabled={pending} onClick={() => run(() => setAutomationStatusAction(a.id, "paused"), "Paused.")}><Pause className="size-3.5" aria-hidden /> Pause</button>
            ) : (
              <button type="button" className="btn-accent" disabled={pending} onClick={() => run(() => setAutomationStatusAction(a.id, "active"), "Switched on.")}><Play className="size-3.5" aria-hidden /> Switch on</button>
            )}
            <Link href={`/dashboard/marketing/whatsapp/${wizard}?id=${a.id}`} className="btn-secondary"><Pencil className="size-3.5" aria-hidden /> Edit</Link>
            {a.kind === "journey" ? (
              <Link href={`/dashboard/marketing/whatsapp/journeys/${a.id}`} className="btn-secondary"><Eye className="size-3.5" aria-hidden /> Report</Link>
            ) : a.lastCampaignId ? <Link href={`/dashboard/marketing/whatsapp/campaigns/${a.lastCampaignId}`} className="btn-secondary"><Eye className="size-3.5" aria-hidden /> Report</Link> : null}
            <button type="button" className="btn-secondary" disabled={pending} onClick={() => setToDelete(a)}><Trash2 className="size-3.5" aria-hidden /> Delete</button>
          </div>
        </div>
        <div className="mt-3 flex flex-wrap gap-x-6 gap-y-1 text-[13px]">
          <span><b>{a.stats.sent.toLocaleString()}</b> sent</span>
          <span><b>{a.stats.delivered.toLocaleString()}</b> delivered ({pct(a.stats.delivered, a.stats.sent)}%)</span>
          <span><b>{a.stats.read.toLocaleString()}</b> read ({pct(a.stats.read, a.stats.sent)}%)</span>
          {a.stats.failed > 0 ? <span className="text-red-600"><b>{a.stats.failed}</b> failed</span> : null}
          {a.kind === "drip" || a.kind === "journey" ? <span className="text-muted-foreground">{a.people.active} in progress · {a.people.completed} finished · {a.people.exited} stopped early</span> : null}
        </div>
      </div>
    );
  };

  return (
    <>
      <WaPageHeader
        title="Automations"
        description="Messages that send themselves: reminders on a customer's date, drip sequences and branching journeys after they join a list, and the confirmation when someone unsubscribes."
        actions={
          <>
            <Link href="/dashboard/marketing/whatsapp/reminder-wizard" className="btn-secondary"><Cake className="size-3.5" aria-hidden /> New reminder</Link>
            <Link href="/dashboard/marketing/whatsapp/drip-wizard" className="btn-secondary"><Layers className="size-3.5" aria-hidden /> New drip sequence</Link>
            <Link href="/dashboard/marketing/whatsapp/journey-wizard" className="btn-accent"><Plus className="size-3.5" aria-hidden /> New journey</Link>
          </>
        }
      />

      <section className="mb-6 wa-card border border-border p-5">
        <h2 className="font-display text-base font-bold">Unsubscribe confirmation</h2>
        <p className="mt-1 max-w-2xl text-[13.5px] text-muted-foreground">Customers who received a campaign and reply STOP are removed from all campaigns automatically - that always happens. Your AI agent answers them like any other message. Turn this on only if you also want a short, standard confirmation sent automatically.</p>
        <label className="mt-3 flex items-center gap-2 text-[13.5px]">
          <input type="checkbox" checked={enabled} onChange={(e) => setEnabled(e.target.checked)} className="size-4" />
          Also send a confirmation when someone unsubscribes
        </label>
        {enabled ? (
          <div className="mt-3 max-w-2xl">
            <Textarea className="dashboard-input min-h-[80px]" value={text} maxLength={MAX_CUSTOM_REPLY} onChange={(e) => setText(e.target.value)} placeholder={`Leave blank to use the built-in wording: “${UNSUBSCRIBE_REPLIES.en}”`} />
            <p className="mt-1.5 text-[12.5px] text-muted-foreground">Blank = built-in wording in English, Arabic or Hindi, matching what the customer wrote. Your own text is sent as written to everyone, so write it in the language your customers use. Don&apos;t include an offer. Your AI agent may also answer the STOP message; if customers see two replies, switch this off.</p>
          </div>
        ) : null}
        <button type="button" className="btn-secondary mt-3" disabled={pending} onClick={() => run(() => saveWaSettingsAction({ unsubscribeReplyEnabled: enabled, unsubscribeReplyText: text }), "Saved.")}>Save</button>
      </section>

      <section className="mb-6">
        <SectionHeader icon={<Cake className="size-4" aria-hidden />} title="Date reminders" href="/dashboard/marketing/whatsapp/reminder-wizard" label="New reminder" showAdd={reminders.length > 0} />
        {reminders.length === 0 ? (
          <div className="wa-card border border-dashed border-border px-6 py-6 text-center">
            <p className="text-sm text-muted-foreground">No reminders yet. Send birthday wishes, renewal notices or appointment reminders automatically from a date on each contact.</p>
            <Link href="/dashboard/marketing/whatsapp/reminder-wizard" className="btn-accent mt-4 inline-flex"><Cake className="size-3.5" aria-hidden /> Create a date reminder</Link>
          </div>
        ) : <div className="grid gap-3">{reminders.map((a) => <Card key={a.id} a={a} />)}</div>}
      </section>

      <section className="mb-6">
        <SectionHeader icon={<GitBranch className="size-4" aria-hidden />} title="Journeys" href="/dashboard/marketing/whatsapp/journey-wizard" label="New journey" showAdd={journeys.length > 0} />
        {journeys.length === 0 ? (
          <div className="wa-card border border-dashed border-border px-6 py-6 text-center">
            <p className="text-sm text-muted-foreground">No journeys yet. Like a drip sequence, but it can take a different path depending on what the customer does: follow up only with people who didn&apos;t tap the button, tag the ones who replied, and more.</p>
            <Link href="/dashboard/marketing/whatsapp/journey-wizard" className="btn-accent mt-4 inline-flex"><GitBranch className="size-3.5" aria-hidden /> Create a journey</Link>
          </div>
        ) : <div className="grid gap-3">{journeys.map((a) => <Card key={a.id} a={a} />)}</div>}
      </section>

      <section>
        <SectionHeader icon={<Layers className="size-4" aria-hidden />} title="Drip sequences" href="/dashboard/marketing/whatsapp/drip-wizard" label="New drip sequence" showAdd={drips.length > 0} />
        {drips.length === 0 ? (
          <div className="wa-card border border-dashed border-border px-6 py-6 text-center">
            <p className="text-sm text-muted-foreground">No sequences yet. Send a welcome series to every new lead, with waits in between.</p>
            <Link href="/dashboard/marketing/whatsapp/drip-wizard" className="btn-accent mt-4 inline-flex"><Layers className="size-3.5" aria-hidden /> Create a drip sequence</Link>
          </div>
        ) : <div className="grid gap-3">{drips.map((a) => <Card key={a.id} a={a} />)}</div>}
      </section>

      <AlertDialog open={!!toDelete} onOpenChange={(o) => !o && setToDelete(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete “{toDelete?.name}”?</AlertDialogTitle>
            <AlertDialogDescription>It stops now and anything queued but not yet sent is cancelled. Messages already sent can&apos;t be recalled.</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Keep it</AlertDialogCancel>
            <AlertDialogAction onClick={() => { const t = toDelete; setToDelete(null); if (t) run(() => deleteAutomationAction(t.id), "Deleted."); }}>Delete</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
