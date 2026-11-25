"use client";

import { ArrowLeft, Download, Pause, Play, RefreshCw, Repeat, RotateCcw } from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useTransition } from "react";
import { toast } from "sonner";

import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { exportCampaignCsvAction, exportFlowAnswersCsvAction, pauseCampaignAction, resumeCampaignAction, retryFailedAction } from "@/lib/whatsapp-campaigns/campaign-actions";
import { funnelRates, pct } from "@/lib/whatsapp-campaigns/engine";
import type { CampaignReportData, RecipientRow } from "@/lib/whatsapp-campaigns/report-queries";
import { cn } from "@/lib/utils";

import { CAMPAIGN_STATUS_LABEL, CAMPAIGN_STATUS_STYLE } from "./campaigns-list";
import { downloadTextFile } from "./download";

const STATUS_FILTERS = [
  ["all", "All recipients"], ["delivered", "Delivered"], ["read", "Read"], ["clicked", "Clicked"], ["replied", "Replied"],
  ["notdelivered", "Not delivered"], ["failed", "Rejected (failed)"], ["skipped", "Skipped"], ["queued", "Waiting to send"], ["unknown", "Unconfirmed"], ["optedout", "Unsubscribed"],
  ["submitted", "Submitted the form"],
] as const;

const RECIPIENT_STATUS: Record<string, [string, string]> = {
  queued: ["Waiting", "bg-muted text-muted-foreground"],
  sending: ["Sending", "bg-amber-500/15 text-amber-700 dark:text-amber-400"],
  sent: ["Sent, not delivered yet", "bg-blue-500/15 text-blue-700 dark:text-blue-400"],
  delivered: ["Delivered", "bg-emerald-500/15 text-emerald-700 dark:text-emerald-400"],
  read: ["Read", "bg-emerald-600/20 text-emerald-800 dark:text-emerald-300"],
  failed: ["Rejected", "bg-red-500/15 text-red-700 dark:text-red-400"],
  skipped: ["Skipped", "bg-muted text-muted-foreground"],
  unknown: ["Unconfirmed", "bg-orange-500/15 text-orange-700 dark:text-orange-400"],
};

function Kpi({ label, value, sub, tone }: { label: string; value: string; sub?: string; tone?: string }) {
  return (
    <div className="rounded-2xl border border-border bg-card p-4">
      <div className="text-[12.5px] font-medium text-muted-foreground">{label}</div>
      <div className={cn("mt-1 font-display text-3xl font-extrabold", tone)}>{value}</div>
      {sub ? <div className="mt-0.5 text-[12.5px] text-muted-foreground">{sub}</div> : null}
    </div>
  );
}

function Bar({ label, count, of, color }: { label: string; count: number; of: number; color: string }) {
  const w = of > 0 ? Math.min(100, (count / of) * 100) : 0;
  return (
    <div>
      <div className="mb-1 flex items-baseline justify-between text-[13.5px]">
        <span className="font-medium">{label}</span>
        <span className="text-muted-foreground">{count.toLocaleString()} <span className="text-[12px]">({of > 0 ? Math.round(w * 10) / 10 : 0}%)</span></span>
      </div>
      <div className="h-2.5 overflow-hidden rounded-full bg-muted" role="img" aria-label={`${label}: ${count} of ${of}`}>
        <div className={cn("h-full rounded-full transition-all", color)} style={{ width: `${w}%` }} />
      </div>
    </div>
  );
}

const fmt = (iso: string | null) => (iso ? new Date(iso).toLocaleString() : "—");

type Action = { title: string; detail?: string; at: string | null; tone?: string };

/** Everything a customer did with the message, in order: what they wrote, tapped, opened, or asked for. */
function recipientActions(r: RecipientRow): Action[] {
  const out: Action[] = [];
  let hasReply = false, hasTap = false, hasLink = false, hasStop = false, hasForm = false;
  for (const e of r.events) {
    if (e.kind === "reply") { hasReply = true; out.push({ title: "Replied", detail: e.detail ? `“${e.detail}”` : undefined, at: e.at }); }
    else if (e.kind === "button") { hasTap = true; out.push({ title: "Tapped a button", detail: e.detail ? `“${e.detail}”` : undefined, at: e.at }); }
    else if (e.kind === "link") { hasLink = true; out.push({ title: "Opened a link", detail: e.detail ?? undefined, at: e.at, tone: "text-blue-600" }); }
    else if (e.kind === "opted_out") { hasStop = true; out.push({ title: "Unsubscribed", detail: e.detail ? `wrote “${e.detail}”` : undefined, at: e.at, tone: "text-amber-700" }); }
    else if (e.kind === "order") { hasReply = true; out.push({ title: "Sent a cart", detail: e.detail ?? undefined, at: e.at, tone: "text-emerald-700" }); }
    else if (e.kind === "form") { hasForm = true; out.push({ title: "Filled in the form", at: e.at, tone: "text-violet-700" }); }
  }
  // Older activity (before details were kept) still shows what we know.
  if (r.clickedAt && !hasTap && !hasLink) out.push({ title: `Clicked a button or link${r.clickCount > 1 ? ` ×${r.clickCount}` : ""}`, at: r.clickedAt, tone: "text-blue-600" });
  if (r.repliedAt && !hasReply && !hasTap && !hasForm && !hasStop) out.push({ title: "Replied", at: r.repliedAt });
  if (r.submittedAt && !hasForm) out.push({ title: "Filled in the form", at: r.submittedAt, tone: "text-violet-700" });
  if (r.optedOutAt && !hasStop) out.push({ title: "Unsubscribed", at: r.optedOutAt, tone: "text-amber-700" });
  return out;
}

export function CampaignReport({ data }: { data: CampaignReportData }) {
  const router = useRouter();
  const pathname = usePathname();
  const [pending, startTransition] = useTransition();
  const { campaign: c, counts } = data;
  const rates = funnelRates(counts);
  const live = c.status === "SENDING" || c.status === "SCHEDULED";

  // Statuses arrive over minutes (Meta webhooks), so keep a running campaign fresh.
  useEffect(() => {
    if (!live) return;
    const t = setInterval(() => router.refresh(), 10_000);
    return () => clearInterval(t);
  }, [live, router]);

  const act = (fn: () => Promise<{ error: string } | { success: true }>, ok: string) =>
    startTransition(async () => {
      const r = await fn();
      if ("error" in r) toast.error(r.error);
      else toast.success(ok);
      router.refresh();
    });

  const exportCsv = () =>
    startTransition(async () => {
      const r = await exportCampaignCsvAction(c.id);
      if ("error" in r) return void toast.error(r.error);
      downloadTextFile(r.filename, r.csv);
      toast.success(`Exported ${r.rows.toLocaleString()} rows.`);
    });

  const exportAnswers = () =>
    startTransition(async () => {
      const r = await exportFlowAnswersCsvAction(c.id);
      if ("error" in r) return void toast.error(r.error);
      downloadTextFile(r.filename, r.csv);
      toast.success(`Exported ${r.rows.toLocaleString()} form answers.`);
    });

  const retryFailed = () =>
    startTransition(async () => {
      const r = await retryFailedAction(c.id);
      if ("error" in r) toast.error(r.error);
      else toast.success(`${r.requeued.toLocaleString()} failed messages are being sent again.`);
      router.refresh();
    });

  const nav = (patch: { status?: string; page?: number }) => {
    const p = new URLSearchParams();
    const status = patch.status ?? data.statusFilter;
    if (status !== "all") p.set("status", status);
    const page = patch.page ?? (patch.status ? 1 : data.page);
    if (page > 1) p.set("page", String(page));
    router.push(`${pathname}${p.toString() ? `?${p}` : ""}`);
  };

  const accepted = counts.sent;
  const unreached = counts.failed + counts.unknown;

  return (
    <div className="mx-auto w-full max-w-6xl">
      <Link href="/dashboard/marketing/whatsapp/campaigns" className="mb-3 inline-flex items-center gap-1.5 text-[13.5px] text-muted-foreground hover:underline">
        <ArrowLeft className="size-3.5" aria-hidden /> All campaigns
      </Link>

      <div className="mb-5 flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2.5">
            <h1 className="font-display text-2xl font-extrabold tracking-tight md:text-3xl">{c.name}</h1>
            <Badge variant="outline" className={cn("border-0", CAMPAIGN_STATUS_STYLE[c.status])}>{CAMPAIGN_STATUS_LABEL[c.status] ?? c.status}</Badge>
          </div>
          <p className="mt-1 text-sm text-muted-foreground">
            {c.templateName ?? "Template removed"}
            {c.status === "SCHEDULED" && c.scheduledAt ? ` · Sends ${fmt(c.scheduledAt)}${c.timezone ? ` (set in ${c.timezone})` : ""}` : c.startedAt ? ` · Started ${fmt(c.startedAt)}` : ""}
            {c.completedAt ? ` · Finished ${fmt(c.completedAt)}` : ""}
          </p>
        </div>
        <div className="flex items-center gap-2">
          {live ? <span className="inline-flex items-center gap-1.5 text-[12.5px] text-muted-foreground"><RefreshCw className="size-3 animate-spin" aria-hidden /> Updating live</span> : null}
          {c.status === "SENDING" || c.status === "SCHEDULED" ? (
            <button type="button" className="btn-secondary" disabled={pending} onClick={() => act(() => pauseCampaignAction(c.id), "Campaign paused.")}>
              <Pause className="size-3.5" aria-hidden /> Pause
            </button>
          ) : null}
          {c.status === "PAUSED" ? (
            <button type="button" className="btn-accent" disabled={pending} onClick={() => act(() => resumeCampaignAction(c.id), "Campaign resumed.")}>
              <Play className="size-3.5" aria-hidden /> Resume
            </button>
          ) : null}
          {counts.failed > 0 && c.status !== "SCHEDULED" && c.status !== "SENDING" ? (
            <button type="button" className="btn-secondary" disabled={pending} onClick={retryFailed} title="Send the failed messages again (only those a retry can fix)">
              <RotateCcw className="size-3.5" aria-hidden /> Retry failed ({counts.failed.toLocaleString()})
            </button>
          ) : null}
          {counts.sent > 0 ? (
            <Link href={`/dashboard/marketing/whatsapp/campaign-wizard?retarget=${c.id}`} className="btn-secondary" title="Send a follow-up to people from this campaign, e.g. those who didn't read it">
              <Repeat className="size-3.5" aria-hidden /> Retarget
            </Link>
          ) : null}
          <button type="button" className="btn-secondary" disabled={pending} onClick={exportCsv} title="Download every customer with delivery, replies, buttons, links, unsubscribes and form answers">
            <Download className="size-3.5" aria-hidden /> Download
          </button>
        </div>
      </div>

      {c.status === "PAUSED" && c.pauseReason ? (
        <Alert variant="destructive" className="mb-4">
          <AlertTitle>This campaign was paused automatically</AlertTitle>
          <AlertDescription>{c.pauseReason}</AlertDescription>
        </Alert>
      ) : null}
      {counts.unknown > 0 ? (
        <Alert className="mb-4">
          <AlertTitle>{counts.unknown} message{counts.unknown === 1 ? "" : "s"} unconfirmed</AlertTitle>
          <AlertDescription>
            Meta didn&apos;t answer for these, so they were not retried (to avoid sending twice). If WhatsApp later reports them, they update here by themselves.
          </AlertDescription>
        </Alert>
      ) : null}

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Kpi label="Recipients" value={counts.total.toLocaleString()} sub={`${accepted.toLocaleString()} sent to WhatsApp${counts.queued ? ` · ${counts.queued.toLocaleString()} waiting` : ""}`} />
        <Kpi label="Delivered" value={`${rates.deliveredRate}%`} sub={`${counts.delivered.toLocaleString()} customers`} tone="text-emerald-600" />
        <Kpi label="Read" value={`${rates.readRate}%`} sub={`${counts.read.toLocaleString()} customers`} tone="text-emerald-700" />
        <Kpi label="Clicked" value={`${rates.clickRate}%`} sub={`${counts.clicked.toLocaleString()} customers · ${data.linkClicks.toLocaleString()} link taps`} tone="text-blue-600" />
        <Kpi label="Replied" value={counts.replied.toLocaleString()} sub={`${rates.replyRate}% of sent · they're in your inbox`} />
        <Kpi
          label="Not delivered"
          value={(counts.failed + counts.unknown + Math.max(counts.sent - counts.delivered, 0)).toLocaleString()}
          sub={`${counts.failed.toLocaleString()} rejected · ${Math.max(counts.sent - counts.delivered, 0).toLocaleString()} not confirmed yet${counts.unknown ? ` · ${counts.unknown.toLocaleString()} unconfirmed` : ""}`}
          tone={counts.failed ? "text-red-600" : undefined}
        />
        {data.flow ? (
          <Kpi
            label="Form answers"
            value={data.flow.submitted.toLocaleString()}
            sub={`${pct(data.flow.submitted, counts.sent)}% of sent filled in the form`}
            tone="text-violet-600"
          />
        ) : null}
        <Kpi label="Unsubscribed" value={counts.optedOut.toLocaleString()} sub="asked to stop messages" tone={counts.optedOut ? "text-amber-600" : undefined} />
        <Kpi label="Skipped" value={counts.skipped.toLocaleString()} sub="opted out or missing data" />
      </div>

      <div className="mt-5 grid gap-4 lg:grid-cols-2">
        <section className="rounded-2xl border border-border bg-card p-5">
          <h2 className="mb-4 font-display text-base font-bold">Delivery funnel</h2>
          <div className="space-y-4">
            <Bar label="Sent to WhatsApp" count={counts.sent} of={counts.total - counts.skipped} color="bg-blue-500" />
            <Bar label="Delivered" count={counts.delivered} of={counts.sent} color="bg-emerald-500" />
            <Bar label="Read" count={counts.read} of={counts.sent} color="bg-emerald-700" />
            <Bar label="Clicked a button or link" count={counts.clicked} of={counts.sent} color="bg-indigo-500" />
            <Bar label="Replied" count={counts.replied} of={counts.sent} color="bg-violet-500" />
          </div>
          <p className="mt-4 text-[12.5px] text-muted-foreground">
            Delivered, read, clicked and replied are shown as a share of the messages WhatsApp accepted. Read receipts only appear for customers who have them turned on.
          </p>
        </section>

        <section className="rounded-2xl border border-border bg-card p-5">
          <h2 className="mb-4 font-display text-base font-bold">Not delivered, and why</h2>
          {data.failures.length === 0 ? (
            <p className="text-sm text-muted-foreground">Nothing failed or was skipped.</p>
          ) : (
            <ul className="space-y-3">
              {data.failures.map((f, i) => (
                <li key={i} className="flex items-start justify-between gap-3 text-[13.5px]">
                  <span>{f.reason}{f.code ? <span className="ml-1.5 text-[12px] text-muted-foreground">(code {f.code})</span> : null}</span>
                  <span className="shrink-0 font-semibold">{f.count.toLocaleString()}</span>
                </li>
              ))}
            </ul>
          )}
          {unreached > 0 ? <p className="mt-4 text-[12.5px] text-muted-foreground">{unreached.toLocaleString()} customers did not receive this message.</p> : null}
          {Object.keys(c.trackedLinks).length > 0 ? (
            <div className="mt-5 border-t border-border pt-4 text-[13px]">
              <div className="mb-1 font-semibold">Tracked links</div>
              {Object.entries(c.trackedLinks).map(([k, url]) => <div key={k} className="truncate text-muted-foreground" dir="ltr">{url}</div>)}
            </div>
          ) : null}
        </section>
      </div>

      {data.flow ? (
        <section className="mt-5 rounded-2xl border border-border bg-card" id="form-answers">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border p-4">
            <div>
              <h2 className="font-display text-base font-bold">
                Form answers <span className="text-[13px] font-normal text-muted-foreground">({data.flow.submitted.toLocaleString()})</span>
              </h2>
              <p className="text-[12.5px] text-muted-foreground">
                {data.flow.flowName ? `From “${data.flow.flowName}”. ` : ""}Each row is one customer who filled in and sent the form.
              </p>
            </div>
            {data.flow.responses.length > 0 ? (
              <button type="button" className="btn-secondary" disabled={pending} onClick={exportAnswers}>
                <Download className="size-3.5" aria-hidden /> Download answers
              </button>
            ) : null}
          </div>
          {data.flow.responses.length === 0 ? (
            <p className="p-6 text-center text-sm text-muted-foreground">
              No one has filled in the form yet. Answers appear here as soon as customers send them, usually within seconds.
            </p>
          ) : (
            <div className="overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Customer</TableHead>
                    <TableHead>Submitted</TableHead>
                    {data.flow.columns.map((k) => <TableHead key={k.key} className="whitespace-nowrap">{k.label}</TableHead>)}
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {data.flow.responses.map((r) => (
                    <TableRow key={r.id}>
                      <TableCell>
                        <div className="font-medium">{r.name || "—"}</div>
                        <div className="text-[12.5px] text-muted-foreground" dir="ltr">+{r.phone}</div>
                      </TableCell>
                      <TableCell className="whitespace-nowrap text-[12.5px]">{fmt(r.receivedAt)}</TableCell>
                      {data.flow!.columns.map((k) => <TableCell key={k.key} className="max-w-[260px] text-[13px]">{r.answers[k.key] || "—"}</TableCell>)}
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
              {data.flow.truncated ? <p className="border-t border-border p-3 text-[12.5px] text-muted-foreground">Showing the latest {data.flow.responses.length}. Download answers for all of them.</p> : null}
            </div>
          )}
        </section>
      ) : null}

      <section className="mt-5 rounded-2xl border border-border bg-card">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border p-4">
          <h2 className="font-display text-base font-bold">Recipients <span className="text-[13px] font-normal text-muted-foreground">({data.recipientTotal.toLocaleString()})</span></h2>
          <Select value={data.statusFilter} onValueChange={(v) => nav({ status: v })}>
            <SelectTrigger className="dashboard-input h-9 w-[200px]"><SelectValue /></SelectTrigger>
            <SelectContent>{STATUS_FILTERS.filter(([v]) => v !== "submitted" || !!data.flow).map(([v, l]) => <SelectItem key={v} value={v}>{l}</SelectItem>)}</SelectContent>
          </Select>
        </div>
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Customer</TableHead>
              <TableHead>Status</TableHead>
              <TableHead>Delivery</TableHead>
              <TableHead>What they did</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {data.recipients.length === 0 ? (
              <TableRow><TableCell colSpan={4} className="py-8 text-center text-muted-foreground">No recipients match this filter.</TableCell></TableRow>
            ) : data.recipients.map((r) => {
              const [label, cls] = RECIPIENT_STATUS[r.status] ?? [r.status, "bg-muted"];
              const actions = recipientActions(r);
              return (
                <TableRow key={r.id} className="align-top">
                  <TableCell>
                    <div className="font-medium">{r.name || "—"}</div>
                    <div className="text-[12.5px] text-muted-foreground" dir="ltr">+{r.phone}</div>
                    {r.email ? <div className="text-[12.5px] text-muted-foreground" dir="ltr">{r.email}</div> : null}
                    {r.tags.length ? <div className="mt-1 flex flex-wrap gap-1">{r.tags.slice(0, 4).map((t) => <span key={t} className="rounded-full bg-muted px-2 py-0.5 text-[11px] text-muted-foreground">{t}</span>)}</div> : null}
                  </TableCell>
                  <TableCell>
                    <Badge variant="outline" className={cn("border-0", cls)}>{label}</Badge>
                    {r.error && (r.status === "failed" || r.status === "skipped" || r.status === "unknown") ? <div className="mt-1 max-w-[260px] text-[12px] text-muted-foreground">{r.error}</div> : null}
                    {r.optedOutAt ? <div className="mt-1"><Badge variant="outline" className="border-0 bg-amber-500/15 text-amber-700 dark:text-amber-400">Unsubscribed</Badge></div> : null}
                  </TableCell>
                  <TableCell className="whitespace-nowrap text-[12.5px] leading-relaxed">
                    <div><span className="text-muted-foreground">Sent</span> {fmt(r.sentAt)}</div>
                    <div><span className="text-muted-foreground">Delivered</span> {fmt(r.deliveredAt)}</div>
                    <div><span className="text-muted-foreground">Read</span> {fmt(r.readAt)}</div>
                  </TableCell>
                  <TableCell className="min-w-[240px] text-[12.5px]">
                    {actions.length === 0 ? <span className="text-muted-foreground">No action yet</span> : (
                      <ul className="space-y-1">
                        {actions.map((a, i) => (
                          <li key={i} className="leading-snug">
                            <span className={cn("font-medium", a.tone)}>{a.title}</span>
                            {a.detail ? <span className="text-muted-foreground"> {a.detail}</span> : null}
                            {a.at ? <span className="block text-[11.5px] text-muted-foreground">{fmt(a.at)}</span> : null}
                          </li>
                        ))}
                      </ul>
                    )}
                  </TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
        {data.pages > 1 ? (
          <div className="flex items-center justify-between border-t border-border p-3 text-[13px] text-muted-foreground">
            <span>Page {data.page} of {data.pages}</span>
            <div className="flex gap-2">
              <button type="button" className="btn-secondary" disabled={data.page <= 1} onClick={() => nav({ page: data.page - 1 })}>Previous</button>
              <button type="button" className="btn-secondary" disabled={data.page >= data.pages} onClick={() => nav({ page: data.page + 1 })}>Next</button>
            </div>
          </div>
        ) : null}
      </section>
    </div>
  );
}
