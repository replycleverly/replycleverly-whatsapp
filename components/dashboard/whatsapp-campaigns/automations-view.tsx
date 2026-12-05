"use client";

import { BarChart3, Eye, Pause, Pencil, Play, Plus, Trash2 } from "lucide-react";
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
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import { deleteAutomationAction, setAutomationStatusAction } from "@/lib/whatsapp-campaigns/automation-actions";
import type { AutomationListItem } from "@/lib/whatsapp-campaigns/automation-queries";
import { describeDelay, type DripConfig, type ReminderConfig } from "@/lib/whatsapp-campaigns/automation-config";
import { pct } from "@/lib/whatsapp-campaigns/engine";
import { countSends, describeStart, type JourneyConfig } from "@/lib/whatsapp-campaigns/journey-config";
import { journeyState, type JourneyState } from "@/lib/whatsapp-campaigns/journey-schedule";
import { cn } from "@/lib/utils";

import { JourneyTemplates } from "./journey-templates";
import { WaPageHeader } from "./page-header";

const BUILDER = "/dashboard/marketing/whatsapp/journey-wizard";

const STATE: Record<JourneyState, [string, string]> = {
  draft: ["Draft", "bg-muted text-muted-foreground"],
  scheduled: ["Scheduled", "bg-sky-500/15 text-sky-700 dark:text-sky-400"],
  on: ["On", "bg-emerald-500/15 text-emerald-700 dark:text-emerald-400"],
  paused: ["Paused", "bg-orange-500/15 text-orange-700 dark:text-orange-400"],
  ended: ["Ended", "bg-slate-500/15 text-slate-700 dark:text-slate-300"],
};

const KIND = { journey: "Journey", reminder: "Date reminder", drip: "Drip sequence" } as const;

function describe(a: AutomationListItem): string {
  if (a.kind === "reminder") {
    const c = a.config as unknown as ReminderConfig;
    const when = c.daysBefore === 0 ? "on" : `${c.daysBefore} day(s) before`;
    return `${when} “${c.dateField}” · ${c.sendTime} ${c.timezone} · ${c.repeat === "yearly" ? "every year" : "once"}`;
  }
  if (a.kind === "journey") {
    const c = a.config as unknown as JourneyConfig;
    const sends = countSends(c.steps ?? []);
    return [`${describeStart(c)} · ${sends} message card${sends === 1 ? "" : "s"}`, c.description?.trim()].filter(Boolean).join(" · ");
  }
  const c = a.config as unknown as DripConfig;
  const steps = c.steps ?? [];
  return `When added to “${c.tag}” · ${steps.length} message${steps.length === 1 ? "" : "s"}${steps.length > 1 ? ` (${steps.slice(1).map((s) => describeDelay(s.delayHours)).join(", ")} apart)` : ""}`;
}

/** Everything that sends by itself, in one list: journeys, and the reminders and drips made before journeys. */
export function AutomationsView({ items }: { items: AutomationListItem[] }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [toDelete, setToDelete] = useState<AutomationListItem | null>(null);
  const [tab, setTab] = useState<"mine" | "templates">("mine");

  const run = (fn: () => Promise<{ error: string } | { success: true }>, ok: string) =>
    startTransition(async () => {
      const r = await fn();
      if ("error" in r) toast.error(r.error);
      else toast.success(ok);
      router.refresh();
    });

  const Card = ({ a }: { a: AutomationListItem }) => {
    const state = journeyState(a.status, a.kind === "journey" ? (a.config as unknown as JourneyConfig) : {}, new Date());
    const [label, cls] = STATE[state];
    const wizard = a.kind === "reminder" ? "reminder-wizard" : a.kind === "journey" ? "journey-wizard" : "drip-wizard";
    return (
      <div className="wa-card border border-border p-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="truncate font-display text-[15px] font-bold">{a.name}</h3>
              <Badge variant="outline" className={cn("border-0", cls)}>{label}</Badge>
              <Badge variant="outline" className="text-muted-foreground">{KIND[a.kind]}</Badge>
            </div>
            <p className="mt-0.5 text-[13px] text-muted-foreground">{describe(a)}</p>
          </div>
          <div className="flex shrink-0 flex-wrap gap-1.5">
            {state === "on" || state === "scheduled" ? (
              <button type="button" className="btn-secondary" disabled={pending} onClick={() => run(() => setAutomationStatusAction(a.id, "paused"), "Paused.")}><Pause className="size-3.5" aria-hidden /> Pause</button>
            ) : state === "ended" ? (
              <Tooltip>
                <TooltipTrigger asChild>
                  <span><button type="button" className="btn-secondary" disabled><Play className="size-3.5" aria-hidden /> Switch on</button></span>
                </TooltipTrigger>
                <TooltipContent>Its end date has passed. Edit it and change the end date.</TooltipContent>
              </Tooltip>
            ) : (
              <button type="button" className="btn-accent" disabled={pending} onClick={() => run(() => setAutomationStatusAction(a.id, "active"), "Switched on.")}><Play className="size-3.5" aria-hidden /> Switch on</button>
            )}
            <Link href={`${BUILDER}?id=${a.id}&view=1`} className="btn-secondary"><Eye className="size-3.5" aria-hidden /> View</Link>
            <Link href={`/dashboard/marketing/whatsapp/${wizard}?id=${a.id}`} className="btn-secondary"><Pencil className="size-3.5" aria-hidden /> Edit</Link>
            {a.kind === "journey" ? (
              <Link href={`/dashboard/marketing/whatsapp/journeys/${a.id}`} className="btn-secondary"><BarChart3 className="size-3.5" aria-hidden /> Report</Link>
            ) : a.lastCampaignId ? <Link href={`/dashboard/marketing/whatsapp/campaigns/${a.lastCampaignId}`} className="btn-secondary"><BarChart3 className="size-3.5" aria-hidden /> Report</Link> : null}
            <button type="button" className="btn-secondary" disabled={pending} onClick={() => setToDelete(a)}><Trash2 className="size-3.5" aria-hidden /> Delete</button>
          </div>
        </div>
        <dl className="mt-3 grid gap-1 text-[13px] sm:grid-cols-[auto_1fr] sm:gap-x-3">
          {a.kind === "drip" || a.kind === "journey" ? (
            <>
              <dt className="font-semibold text-muted-foreground">Customers</dt>
              <dd className="flex flex-wrap gap-x-5">
                <span><b>{(a.people.active + a.people.completed + a.people.exited).toLocaleString()}</b> entered</span>
                <span><b>{a.people.active.toLocaleString()}</b> in progress</span>
                <span><b>{a.people.completed.toLocaleString()}</b> finished</span>
                <span><b>{a.people.exited.toLocaleString()}</b> stopped early</span>
              </dd>
            </>
          ) : null}
          <dt className="font-semibold text-muted-foreground">Messages</dt>
          <dd className="flex flex-wrap gap-x-5">
            <span><b>{a.stats.sent.toLocaleString()}</b> sent</span>
            <span><b>{a.stats.delivered.toLocaleString()}</b> delivered ({pct(a.stats.delivered, a.stats.sent)}%)</span>
            <span><b>{a.stats.read.toLocaleString()}</b> read ({pct(a.stats.read, a.stats.sent)}%)</span>
            {a.stats.failed > 0 ? <span className="text-red-600"><b>{a.stats.failed}</b> failed</span> : null}
          </dd>
        </dl>
      </div>
    );
  };

  return (
    <TooltipProvider>
      <Tabs value={tab} onValueChange={(v) => setTab(v === "templates" ? "templates" : "mine")}>
        <WaPageHeader
          title="Journey Builder"
          description="Messages that send themselves: welcome series, birthday and renewal reminders, follow-ups and win-backs."
          actions={
            <>
              <TabsList>
                <TabsTrigger value="mine">My journeys</TabsTrigger>
                <TabsTrigger value="templates">Journey templates</TabsTrigger>
              </TabsList>
              <Link href={BUILDER} className="btn-accent"><Plus className="size-3.5" aria-hidden /> New journey</Link>
            </>
          }
        />

        <TabsContent value="templates">
          <JourneyTemplates builderHref={BUILDER} />
        </TabsContent>
        <TabsContent value="mine">
      {items.length === 0 ? (
        <div className="wa-card border border-dashed border-border px-6 py-10 text-center">
          <p className="mx-auto max-w-lg text-sm text-muted-foreground">No journeys yet. Pick a ready-made one, or start with a blank sheet.</p>
          <div className="mt-4 flex flex-wrap justify-center gap-2">
            <button type="button" className="btn-secondary" onClick={() => setTab("templates")}>See journey templates</button>
            <Link href={BUILDER} className="btn-accent"><Plus className="size-3.5" aria-hidden /> New journey</Link>
          </div>
        </div>
      ) : (
        <div className="grid gap-3">{items.map((a) => <Card key={a.id} a={a} />)}</div>
      )}
        </TabsContent>
      </Tabs>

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
    </TooltipProvider>
  );
}
