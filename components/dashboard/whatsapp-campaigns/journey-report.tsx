"use client";

import { Eye, Pencil } from "lucide-react";
import Link from "next/link";

import { Badge } from "@/components/ui/badge";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { describeCondition, describeHours, describeReaction, describeStart, flattenJourney, pathsOf, type JourneyStep } from "@/lib/whatsapp-campaigns/journey-config";
import type { JourneyReport } from "@/lib/whatsapp-campaigns/journey-queries";
import { pct } from "@/lib/whatsapp-campaigns/engine";
import { cn } from "@/lib/utils";

import { WaPageHeader } from "./page-header";

const BASE = "/dashboard/marketing/whatsapp";

const STATUS: Record<string, [string, string]> = {
  draft: ["Draft", "bg-muted text-muted-foreground"],
  active: ["On", "bg-emerald-500/15 text-emerald-700 dark:text-emerald-400"],
  paused: ["Paused", "bg-orange-500/15 text-orange-700 dark:text-orange-400"],
};

const OUTCOME: Record<string, string> = {
  sent: "Message sent",
  waited: "Finished waiting",
  reacted: "Reacted",
  timed_out: "Didn't react in time",
  yes: "Took the “yes” path",
  no: "Took the “no” path",
  notified: "Team told",
  tagged: "Tag updated",
  ended: "Reached the end",
};

function Stat({ label, value, hint, tone }: { label: string; value: number | string; hint?: string; tone?: string }) {
  return (
    <div className="wa-card border border-border p-4">
      <p className="text-[13px] text-muted-foreground">{label}</p>
      <p className={cn("mt-1 font-display text-3xl font-extrabold", tone)}>{value}</p>
      {hint ? <p className="mt-0.5 text-[12.5px] text-muted-foreground">{hint}</p> : null}
    </div>
  );
}

function Count({ n, of, label, tone }: { n: number; of: number; label: string; tone?: string }) {
  return (
    <span className="inline-flex items-baseline gap-1.5 rounded-lg bg-muted/60 px-2.5 py-1 text-[13px]">
      <b className={tone}>{n}</b> {label} {of > 0 ? <span className="text-muted-foreground">({pct(n, of)}%)</span> : null}
    </span>
  );
}

function Tree({ steps, r, templateNames, sendNo, depth = 0 }: { steps: JourneyStep[]; r: JourneyReport; templateNames: Record<string, string>; sendNo: Map<string, number>; depth?: number }) {
  return (
    <ol className={cn("space-y-3", depth > 0 && "ml-4 mt-3 border-l-2 border-border pl-4")}>
      {steps.map((s) => {
        const st = r.steps[s.id] ?? { outcomes: {}, here: 0, entered: 0 };
        const msg = r.messages[s.id];
        return (
          <li key={s.id} className="rounded-xl border border-border bg-card p-3.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-[14px] font-semibold">
                {s.type === "send" ? <>Message {sendNo.get(s.id)}: {templateNames[s.templateId] ?? "template"}</> : null}
                {s.type === "wait" ? <>Wait {describeHours(s.hours)}</> : null}
                {s.type === "wait_for" ? <>Wait up to {describeHours(s.hours)} for the customer to {describeReaction(s.condition)}</> : null}
                {s.type === "branch" ? <>If the customer {describeCondition(s.condition)}</> : null}
                {s.type === "buttons" ? <>Wait up to {describeHours(s.hours)} for a button tap</> : null}
                {s.type === "notify" ? <>Tell my team: {s.note}</> : null}
                {s.type === "tag" ? <>{s.action === "add" ? "Add" : "Remove"} the tag “{s.tag}”</> : null}
                {s.type === "end" ? <>End</> : null}
              </p>
              <div className="flex flex-wrap items-center gap-1.5 text-[13px]">
                <Count n={st.entered} of={r.people.total} label="reached this" />
                {st.here > 0 ? <span className="rounded-lg bg-sky-500/10 px-2.5 py-1 text-sky-700 dark:text-sky-400"><b>{st.here}</b> here now</span> : null}
              </div>
            </div>

            {s.type === "send" && msg ? (
              <div className="mt-2 flex flex-wrap items-center gap-1.5">
                <Count n={msg.delivered} of={msg.sent} label="delivered" />
                <Count n={msg.read} of={msg.sent} label="read" />
                <Count n={msg.clicked} of={msg.sent} label="clicked" />
                <Count n={msg.replied} of={msg.sent} label="replied" />
                {msg.failed > 0 ? <Count n={msg.failed} of={msg.sent} label="failed" tone="text-red-600" /> : null}
                <Link href={`${BASE}/campaigns/${msg.campaignId}`} className="ml-1 inline-flex items-center gap-1 text-[13px] text-[var(--accent)] hover:underline">
                  <Eye className="size-3.5" aria-hidden /> Message report
                </Link>
              </div>
            ) : null}
            {s.type === "send" && !msg ? <p className="mt-1 text-[13px] text-muted-foreground">Nothing sent yet.</p> : null}

            {s.type === "wait_for" ? (
              <>
                <div className="mt-2 flex flex-wrap gap-1.5">
                  <Count n={st.outcomes.reacted ?? 0} of={st.entered} label="did it" tone="text-emerald-700 dark:text-emerald-400" />
                  <Count n={st.outcomes.timed_out ?? 0} of={st.entered} label="didn't in time" tone="text-orange-700 dark:text-orange-400" />
                </div>
                <p className="mt-3 text-[13px] font-bold text-emerald-700 dark:text-emerald-400">If they do</p>
                {s.yes.length ? <Tree steps={s.yes} r={r} templateNames={templateNames} sendNo={sendNo} depth={depth + 1} /> : <p className="ml-4 text-[13px] text-muted-foreground">Nothing more.</p>}
                <p className="mt-3 text-[13px] font-bold text-orange-700 dark:text-orange-400">If they don&apos;t</p>
                {s.no.length ? <Tree steps={s.no} r={r} templateNames={templateNames} sendNo={sendNo} depth={depth + 1} /> : <p className="ml-4 text-[13px] text-muted-foreground">Nothing more.</p>}
              </>
            ) : null}

            {s.type === "buttons" ? (
              <>
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {s.paths.map((p) => <Count key={p.id} n={st.outcomes[`path:${p.id}`] ?? 0} of={st.entered} label={`tapped “${p.label}”`} tone="text-emerald-700 dark:text-emerald-400" />)}
                  <Count n={st.outcomes.timed_out ?? 0} of={st.entered} label="no tap in time" tone="text-orange-700 dark:text-orange-400" />
                </div>
                {pathsOf(s).map((p) => (
                  <div key={p.side}>
                    <p className={cn("mt-3 text-[13px] font-bold", p.side === "no" ? "text-orange-700 dark:text-orange-400" : "text-emerald-700 dark:text-emerald-400")}>{p.side === "no" ? "If they tap nothing" : `If they tap “${p.label}”`}</p>
                    {p.steps.length ? <Tree steps={p.steps} r={r} templateNames={templateNames} sendNo={sendNo} depth={depth + 1} /> : <p className="ml-4 text-[13px] text-muted-foreground">Nothing more.</p>}
                  </div>
                ))}
              </>
            ) : null}

            {s.type === "branch" ? (
              <>
                <div className="mt-2 flex flex-wrap gap-1.5">
                  <Count n={st.outcomes.yes ?? 0} of={st.entered} label="yes" tone="text-emerald-700 dark:text-emerald-400" />
                  <Count n={st.outcomes.no ?? 0} of={st.entered} label="no" tone="text-orange-700 dark:text-orange-400" />
                </div>
                <p className="mt-3 text-[13px] font-bold text-emerald-700 dark:text-emerald-400">Yes</p>
                {s.yes.length ? <Tree steps={s.yes} r={r} templateNames={templateNames} sendNo={sendNo} depth={depth + 1} /> : <p className="ml-4 text-[13px] text-muted-foreground">Nothing more.</p>}
                <p className="mt-3 text-[13px] font-bold text-orange-700 dark:text-orange-400">No</p>
                {s.no.length ? <Tree steps={s.no} r={r} templateNames={templateNames} sendNo={sendNo} depth={depth + 1} /> : <p className="ml-4 text-[13px] text-muted-foreground">Nothing more.</p>}
              </>
            ) : null}
          </li>
        );
      })}
    </ol>
  );
}

export function JourneyReportView({ report: r, templateNames }: { report: JourneyReport; templateNames: Record<string, string> }) {
  const [label, cls] = STATUS[r.status] ?? STATUS.draft;
  const all = flattenJourney(r.config.steps);
  const sendNo = new Map(all.filter((s) => s.type === "send").map((s, i) => [s.id, i + 1]));
  const stepLabel = (id: string | null): string => {
    if (!id) return "-";
    const s = all.find((x) => x.id === id);
    if (!s) return "(removed step)";
    return s.type === "send" ? `Message ${sendNo.get(s.id)}` : s.type === "wait" ? "Waiting" : s.type === "wait_for" ? "Waiting for a reaction" : s.type === "buttons" ? "Button paths" : s.type === "branch" ? "If / else" : s.type === "notify" ? "Tell my team" : s.type === "tag" ? "Tag" : "End";
  };
  const outcomeLabel = (outcome: string, nodeId: string | null): string => {
    if (!outcome.startsWith("path:")) return OUTCOME[outcome] ?? outcome;
    const s = all.find((x) => x.id === nodeId);
    const path = s?.type === "buttons" ? s.paths.find((p) => `path:${p.id}` === outcome) : undefined;
    return path ? `Tapped “${path.label}”` : "Tapped a button";
  };

  return (
    <>
      <WaPageHeader
        title={r.name}
        description={`Journey · starts: ${describeStart(r.config)}. See how many customers took each path.`}
        actions={
          <>
            <Link href={`${BASE}/automations`} className="btn-secondary">All journeys</Link>
            <Link href={`${BASE}/journey-wizard?id=${r.id}`} className="btn-secondary"><Pencil className="size-3.5" aria-hidden /> Edit</Link>
          </>
        }
      />
      <div className="mb-4"><Badge variant="outline" className={cn("border-0", cls)}>{label}</Badge></div>

      <div className="mb-6 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Stat label="Customers" value={r.people.total} hint="joined the journey" />
        <Stat label="In progress" value={r.people.active} tone="text-sky-700 dark:text-sky-400" hint="waiting or between steps" />
        <Stat label="Finished" value={r.people.completed} tone="text-emerald-700 dark:text-emerald-400" hint="reached the end of a path" />
        <Stat label="Stopped early" value={r.people.exited} tone="text-orange-700 dark:text-orange-400" hint={r.exitReasons.map((x) => `${x.count} ${x.reason}`).join(" · ") || "opted out, removed ..."} />
      </div>

      <section className="mb-8">
        <h2 className="mb-3 font-display text-base font-bold">How customers move</h2>
        <Tree steps={r.config.steps} r={r} templateNames={templateNames} sendNo={sendNo} />
      </section>

      <section>
        <h2 className="mb-3 font-display text-base font-bold">Customers ({Math.min(r.recent.length, 50)} most recent)</h2>
        {r.recent.length === 0 ? (
          <p className="wa-card border border-dashed border-border px-6 py-6 text-center text-sm text-muted-foreground">No customers have joined yet. They are added while the journey is on, when its start happens: {describeStart(r.config)}.</p>
        ) : (
          <div className="overflow-hidden wa-card border border-border">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Customer</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead>Now at</TableHead>
                  <TableHead>Last thing that happened</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {r.recent.map((c, i) => (
                  <TableRow key={i}>
                    <TableCell><p className="font-medium">{c.contactName || "-"}</p><p className="text-[12.5px] text-muted-foreground">{c.phone}</p></TableCell>
                    <TableCell>
                      {c.status === "active" ? "In progress" : c.status === "completed" ? "Finished" : <span className="text-orange-700 dark:text-orange-400">Stopped{c.exitReason ? `: ${c.exitReason}` : ""}</span>}
                    </TableCell>
                    <TableCell>{c.status === "active" ? stepLabel(c.where) : "-"}</TableCell>
                    <TableCell>
                      {c.lastOutcome ? <>{outcomeLabel(c.lastOutcome, c.lastNode)}<span className="text-muted-foreground"> · {stepLabel(c.lastNode)}{c.lastAt ? ` · ${new Date(c.lastAt).toLocaleString()}` : ""}</span></> : <span className="text-muted-foreground">Joined {new Date(c.enrolledAt).toLocaleString()}</span>}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        )}
      </section>
    </>
  );
}
