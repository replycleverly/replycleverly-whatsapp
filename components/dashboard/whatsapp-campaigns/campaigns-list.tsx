"use client";

import { BarChart3, Megaphone, Pause, Play, Plus, Repeat, Search, Trash2 } from "lucide-react";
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
import { Input } from "@/components/ui/input";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  deleteCampaignAction,
  pauseCampaignAction,
  resumeCampaignAction,
} from "@/lib/whatsapp-campaigns/campaign-actions";
import { pct } from "@/lib/whatsapp-campaigns/engine";
import type { CampaignListRow } from "@/lib/whatsapp-campaigns/report-queries";
import { cn } from "@/lib/utils";

import { WaPageHeader } from "./page-header";

export const CAMPAIGN_STATUS_STYLE: Record<string, string> = {
  DRAFT: "bg-muted text-muted-foreground",
  SCHEDULED: "bg-blue-500/15 text-blue-700 dark:text-blue-400",
  SENDING: "bg-amber-500/15 text-amber-700 dark:text-amber-400",
  SENT: "bg-emerald-500/15 text-emerald-700 dark:text-emerald-400",
  PAUSED: "bg-orange-500/15 text-orange-700 dark:text-orange-400",
  FAILED: "bg-red-500/15 text-red-700 dark:text-red-400",
};

export const CAMPAIGN_STATUS_LABEL: Record<string, string> = {
  DRAFT: "Draft", SCHEDULED: "Scheduled", SENDING: "Sending", SENT: "Sent", PAUSED: "Paused", FAILED: "Failed",
};

const n = (v: unknown) => (typeof v === "number" ? v : 0);

export function CampaignsList({ allItems }: { allItems: CampaignListRow[] }) {
  const router = useRouter();
  const [query, setQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState("ALL");
  const q = query.trim().toLowerCase();
  const items = allItems.filter(
    (c) =>
      (statusFilter === "ALL" || c.status === statusFilter) &&
      (!q || c.name.toLowerCase().includes(q) || c.id.toLowerCase().startsWith(q) || (c.templateName ?? "").toLowerCase().includes(q)),
  );
  const [pending, startTransition] = useTransition();
  const [toDelete, setToDelete] = useState<CampaignListRow | null>(null);

  const run = (fn: () => Promise<{ error: string } | { success: true }>, ok: string) =>
    startTransition(async () => {
      const r = await fn();
      if ("error" in r) toast.error(r.error);
      else toast.success(ok);
      router.refresh();
    });

  return (
    <>
      <WaPageHeader
        title="Campaigns"
        description="Send an approved template to your opted-in customers now or on a schedule, then see who received, read and clicked it."
        actions={
          <Link href="/dashboard/marketing/whatsapp/campaign-wizard" className="btn-accent">
            <Plus className="size-3.5" aria-hidden /> New campaign
          </Link>
        }
      />

      {allItems.length > 0 ? (
        <div className="mb-3 flex flex-wrap items-center gap-2">
          <div className="relative">
            <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
            <Input className="dashboard-input w-[260px] pl-9" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search campaign name or template" />
          </div>
          {["ALL", "SCHEDULED", "SENDING", "SENT", "PAUSED", "FAILED"].map((s) => (
            <button key={s} type="button" onClick={() => setStatusFilter(s)}
              className={cn("rounded-full border px-3.5 py-1.5 text-[13px]", statusFilter === s ? "border-[var(--accent)] bg-[var(--accent-soft)] font-semibold" : "border-[var(--border)] hover:bg-[var(--bg-hover)]")}>
              {s === "ALL" ? "All" : CAMPAIGN_STATUS_LABEL[s]}
            </button>
          ))}
        </div>
      ) : null}

      {allItems.length > 0 && items.length === 0 ? (
        <p className="rounded-2xl border border-dashed border-border bg-card px-6 py-10 text-center text-sm text-muted-foreground">No campaigns match your search.</p>
      ) : allItems.length === 0 ? (
        <div className="flex flex-col items-center rounded-2xl border border-dashed border-border bg-card px-6 py-14 text-center">
          <Megaphone className="mb-3 size-9 text-muted-foreground" aria-hidden />
          <h2 className="font-display text-lg font-bold">No campaigns yet</h2>
          <p className="mt-1 max-w-md text-sm text-muted-foreground">
            You need an approved template and at least one opted-in contact. Then it takes four short steps.
          </p>
          <Link href="/dashboard/marketing/whatsapp/campaign-wizard" className="btn-accent mt-5">
            <Plus className="size-3.5" aria-hidden /> Create your first campaign
          </Link>
        </div>
      ) : (
        <div className="overflow-hidden rounded-2xl border border-border bg-card">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Campaign</TableHead>
                <TableHead>Status</TableHead>
                <TableHead className="text-right">Recipients</TableHead>
                <TableHead className="text-right">Delivered</TableHead>
                <TableHead className="text-right">Read</TableHead>
                <TableHead className="text-right">Clicked</TableHead>
                <TableHead className="text-right">Actions</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {items.map((c) => {
                const sent = n(c.stats.sent);
                const when = c.scheduledAt && c.status === "SCHEDULED" ? `Sends ${new Date(c.scheduledAt).toLocaleString()}` : new Date(c.startedAt ?? c.createdAt).toLocaleString();
                return (
                  <TableRow key={c.id}>
                    <TableCell className="max-w-[300px]">
                      <Link href={`/dashboard/marketing/whatsapp/campaigns/${c.id}`} className="block truncate font-medium hover:underline">{c.name}</Link>
                      <div className="truncate text-[12.5px] text-muted-foreground">{c.templateName ?? "Template removed"} · {when}{n(c.stats.formAnswers) > 0 ? ` · ${n(c.stats.formAnswers).toLocaleString()} form answer${n(c.stats.formAnswers) === 1 ? "" : "s"}` : ""}</div>
                    </TableCell>
                    <TableCell>
                      <Badge variant="outline" className={cn("border-0", CAMPAIGN_STATUS_STYLE[c.status])}>{CAMPAIGN_STATUS_LABEL[c.status] ?? c.status}</Badge>
                    </TableCell>
                    <TableCell className="text-right">{n(c.stats.total).toLocaleString()}</TableCell>
                    <TableCell className="text-right">{n(c.stats.delivered).toLocaleString()} <span className="text-[12px] text-muted-foreground">({pct(n(c.stats.delivered), sent)}%)</span></TableCell>
                    <TableCell className="text-right">{n(c.stats.read).toLocaleString()} <span className="text-[12px] text-muted-foreground">({pct(n(c.stats.read), sent)}%)</span></TableCell>
                    <TableCell className="text-right">{n(c.stats.clicked).toLocaleString()} <span className="text-[12px] text-muted-foreground">({pct(n(c.stats.clicked), sent)}%)</span></TableCell>
                    <TableCell className="text-right">
                      <div className="inline-flex flex-wrap justify-end gap-1.5">
                        <Link href={`/dashboard/marketing/whatsapp/campaigns/${c.id}`} className="btn-accent !px-3 !py-1.5 text-[13px]" aria-label={`Open report for ${c.name}`}>
                          <BarChart3 className="size-3.5" aria-hidden /> View report
                        </Link>
                        {n(c.stats.sent) > 0 ? (
                          <Link href={`/dashboard/marketing/whatsapp/campaign-wizard?retarget=${c.id}`} className="btn-secondary !px-3 !py-1.5 text-[13px]" aria-label={`Follow up with people from ${c.name}`} title="Send a follow-up to people from this campaign">
                            <Repeat className="size-3.5" aria-hidden /> Follow up
                          </Link>
                        ) : null}
                        {c.status === "SENDING" || c.status === "SCHEDULED" ? (
                          <button type="button" className="btn-secondary !px-3 !py-1.5 text-[13px]" disabled={pending} aria-label={`Pause ${c.name}`}
                            onClick={() => run(() => pauseCampaignAction(c.id), "Campaign paused.")}>
                            <Pause className="size-3.5" aria-hidden /> Pause
                          </button>
                        ) : null}
                        {c.status === "PAUSED" ? (
                          <button type="button" className="btn-secondary !px-3 !py-1.5 text-[13px]" disabled={pending} aria-label={`Resume ${c.name}`}
                            onClick={() => run(() => resumeCampaignAction(c.id), "Campaign resumed.")}>
                            <Play className="size-3.5" aria-hidden /> Resume
                          </button>
                        ) : null}
                        <button type="button" className="btn-secondary !px-3 !py-1.5 text-[13px]" disabled={pending || c.status === "SENDING"} title={c.status === "SENDING" ? "Pause it before deleting" : undefined} aria-label={`Delete ${c.name}`}
                          onClick={() => setToDelete(c)}>
                          <Trash2 className="size-3.5" aria-hidden /> Delete
                        </button>
                      </div>
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </div>
      )}

      <AlertDialog open={!!toDelete} onOpenChange={(o) => !o && setToDelete(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete “{toDelete?.name}”?</AlertDialogTitle>
            <AlertDialogDescription>
              Messages not yet sent will not go out. Messages already delivered can&apos;t be recalled. The campaign and its report are removed from this list.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Keep it</AlertDialogCancel>
            <AlertDialogAction onClick={() => { const t = toDelete; setToDelete(null); if (t) run(() => deleteCampaignAction(t.id), "Campaign deleted."); }}>Delete</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
