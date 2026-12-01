"use client";

import { Clock, GitBranch, Hourglass, MessageSquare, OctagonX, Play, Plus, Save, Tag, Trash2, type LucideIcon } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";

import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { saveJourneyAction } from "@/lib/whatsapp-campaigns/journey-actions";
import {
  MAX_JOURNEY_DEPTH,
  MAX_JOURNEY_STEPS,
  describeCondition,
  describeHours,
  describeReaction,
  emptyJourneyConfig,
  endsList,
  flattenJourney,
  newStep,
  validateJourneyConfig,
  type Condition,
  type JourneyConfig,
  type JourneyStep,
  type ReactionCondition,
} from "@/lib/whatsapp-campaigns/journey-config";
import { summarizeComponents } from "@/lib/whatsapp-campaigns/template-schema";
import { mappingSlots } from "@/lib/whatsapp-campaigns/variables";
import { cn } from "@/lib/utils";

import { DelayInput } from "./drip-wizard";
import { TemplateSelect, TemplateValuesEditor, type ApprovedTemplate } from "./values-editor";
import { StepCard, StepIntro, WizardShell } from "./wizard-shell";

const STEPS = [
  { id: 1, label: "Start" },
  { id: 2, label: "Journey" },
  { id: 3, label: "Review & start" },
];

type Props = {
  templates: ApprovedTemplate[];
  customFields: string[];
  lists: { tag: string; count: number }[];
  initial?: { id: string; name: string; config: JourneyConfig } | null;
};

type Ctx = { templates: ApprovedTemplate[]; customFields: string[]; sendNo: Map<string, number>; total: number };

const ADD: { type: JourneyStep["type"]; label: string; icon: LucideIcon }[] = [
  { type: "send", label: "Send a message", icon: MessageSquare },
  { type: "wait", label: "Wait", icon: Clock },
  { type: "wait_for", label: "Wait for a reaction", icon: Hourglass },
  { type: "branch", label: "If / else", icon: GitBranch },
  { type: "tag", label: "Add or remove a tag", icon: Tag },
  { type: "end", label: "End", icon: OctagonX },
];

const REACTIONS: { value: ReactionCondition["kind"]; label: string }[] = [
  { value: "reply", label: "replies" },
  { value: "button", label: "taps a button" },
  { value: "link", label: "opens a link" },
  { value: "form", label: "fills in a form" },
  { value: "cart", label: "sends a cart" },
];

function ReactionSelect({ value, onChange, allowTag }: { value: Condition; onChange: (c: Condition) => void; allowTag?: boolean }) {
  return (
    <div className="flex flex-wrap items-center gap-2">
      <Select
        value={value.kind}
        onValueChange={(k) => onChange(k === "tag" ? { kind: "tag", tag: "" } : k === "button" ? { kind: "button", label: "" } : ({ kind: k } as Condition))}
      >
        <SelectTrigger className="dashboard-input h-10 w-[190px]"><SelectValue /></SelectTrigger>
        <SelectContent>
          {REACTIONS.map((r) => <SelectItem key={r.value} value={r.value}>{r.label}</SelectItem>)}
          {allowTag ? <SelectItem value="tag">has a tag</SelectItem> : null}
        </SelectContent>
      </Select>
      {value.kind === "button" ? (
        <Input className="dashboard-input h-10 w-[220px]" value={value.label} maxLength={40} placeholder="Button text (blank = any button)" onChange={(e) => onChange({ kind: "button", label: e.target.value })} />
      ) : null}
      {value.kind === "tag" ? (
        <Input className="dashboard-input h-10 w-[200px]" value={value.tag} maxLength={60} placeholder="Tag, e.g. VIP" onChange={(e) => onChange({ kind: "tag", tag: e.target.value })} />
      ) : null}
    </div>
  );
}

function Lane({ tone, title, children }: { tone: "yes" | "no"; title: string; children: React.ReactNode }) {
  return (
    <div className={cn("mt-3 rounded-xl border-l-4 bg-muted/30 p-3", tone === "yes" ? "border-emerald-500" : "border-orange-400")}>
      <p className="mb-2 text-[13px] font-bold">{title}</p>
      {children}
    </div>
  );
}

function StepList({ steps, onChange, ctx, depth }: { steps: JourneyStep[]; onChange: (s: JourneyStep[]) => void; ctx: Ctx; depth: number }) {
  const last = steps[steps.length - 1];
  const closed = last ? endsList(last) : false;
  const canBranch = depth < MAX_JOURNEY_DEPTH;
  const setAt = (i: number, step: JourneyStep) => onChange(steps.map((s, j) => (j === i ? step : s)));

  return (
    <div className="space-y-3">
      {steps.map((s, i) => (
        <StepBlock key={s.id} step={s} ctx={ctx} depth={depth} onChange={(n) => setAt(i, n)} onRemove={() => onChange(steps.filter((_, j) => j !== i))} />
      ))}
      {!closed ? (
        <div className="grid grid-cols-2 gap-2 md:grid-cols-3">
          {ADD.filter((a) => canBranch || (a.type !== "wait_for" && a.type !== "branch")).map((a) => (
            <button
              key={a.type}
              type="button"
              disabled={ctx.total >= MAX_JOURNEY_STEPS}
              className="wa-tile flex items-center gap-2.5 px-3 py-2.5 text-left"
              onClick={() => onChange([...steps, newStep(a.type)])}
            >
              <span className="flex size-9 shrink-0 items-center justify-center rounded-[12px] border-[1.5px] border-[var(--accent-border)] bg-[var(--accent-soft)] text-[var(--accent)]">
                <a.icon className="size-[18px]" aria-hidden />
              </span>
              <span className="min-w-0 leading-tight">
                <span className="flex items-center gap-1 font-display text-[13.5px] font-bold text-[var(--text-primary)]"><Plus className="size-3 shrink-0" aria-hidden /> {a.label}</span>
              </span>
            </button>
          ))}
        </div>
      ) : (
        <p className="text-[12.5px] text-muted-foreground">This path ends here. Remove the last step to add more.</p>
      )}
    </div>
  );
}

function StepBlock({ step, ctx, depth, onChange, onRemove }: { step: JourneyStep; ctx: Ctx; depth: number; onChange: (s: JourneyStep) => void; onRemove: () => void }) {
  const meta = ADD.find((a) => a.type === step.type)!;
  const Icon = meta.icon;
  const title =
    step.type === "send" ? `Message ${ctx.sendNo.get(step.id) ?? ""}` : step.type === "wait" ? "Wait" : step.type === "wait_for" ? "Wait for a reaction" : step.type === "branch" ? "If / else" : step.type === "tag" ? "Tag the customer" : "End";

  return (
    <div className="biz-card" style={{ marginBottom: 0 }}>
      <div className="mb-3 flex items-center justify-between gap-2">
        <h3 className="biz-card-title flex items-center gap-2.5" style={{ marginBottom: 0 }}>
          <span className="flex size-9 items-center justify-center rounded-[12px] border-[1.5px] border-[var(--accent-border)] bg-[var(--accent-soft)] text-[var(--accent)]"><Icon className="size-[18px]" aria-hidden /></span>
          {title}
        </h3>
        <button type="button" className="inline-flex items-center gap-1.5 text-[13px] text-destructive hover:underline" onClick={onRemove}>
          <Trash2 className="size-3.5" aria-hidden /> Remove
        </button>
      </div>

      {step.type === "send" ? <SendEditor step={step} ctx={ctx} onChange={onChange} /> : null}

      {step.type === "wait" ? (
        <div className="flex flex-wrap items-center gap-2 text-[13.5px]">
          <span className="text-muted-foreground">Wait</span>
          <DelayInput hours={step.hours} onChange={(h) => onChange({ ...step, hours: h })} />
          <span className="text-muted-foreground">then carry on</span>
        </div>
      ) : null}

      {step.type === "wait_for" ? (
        <>
          <div className="space-y-2 text-[13.5px]">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-muted-foreground">Wait up to</span>
              <DelayInput hours={step.hours} onChange={(h) => onChange({ ...step, hours: h })} />
              <span className="text-muted-foreground">for the customer to</span>
            </div>
            <ReactionSelect value={step.condition} onChange={(c) => c.kind !== "tag" && onChange({ ...step, condition: c })} />
            <p className="text-[12.5px] text-muted-foreground">Only what they do after this point counts. As soon as they do it, the “yes” path starts; if time runs out, the “no” path does.</p>
          </div>
          <Lane tone="yes" title={`If the customer ${describeCondition(step.condition)}`}>
            <StepList steps={step.yes} onChange={(yes) => onChange({ ...step, yes })} ctx={ctx} depth={depth + 1} />
          </Lane>
          <Lane tone="no" title="If the customer doesn't, within that time">
            <StepList steps={step.no} onChange={(no) => onChange({ ...step, no })} ctx={ctx} depth={depth + 1} />
          </Lane>
        </>
      ) : null}

      {step.type === "branch" ? (
        <>
          <div className="space-y-2 text-[13.5px]">
            <p className="text-muted-foreground">Decide right now: since they joined this journey, has the customer…</p>
            <ReactionSelect allowTag value={step.condition} onChange={(c) => onChange({ ...step, condition: c })} />
          </div>
          <Lane tone="yes" title={`Yes: ${describeCondition(step.condition)}`}>
            <StepList steps={step.yes} onChange={(yes) => onChange({ ...step, yes })} ctx={ctx} depth={depth + 1} />
          </Lane>
          <Lane tone="no" title="No">
            <StepList steps={step.no} onChange={(no) => onChange({ ...step, no })} ctx={ctx} depth={depth + 1} />
          </Lane>
        </>
      ) : null}

      {step.type === "tag" ? (
        <div className="flex flex-wrap items-center gap-2 text-[13.5px]">
          <Select value={step.action} onValueChange={(v) => onChange({ ...step, action: v === "remove" ? "remove" : "add" })}>
            <SelectTrigger className="dashboard-input h-10 w-[120px]"><SelectValue /></SelectTrigger>
            <SelectContent><SelectItem value="add">Add</SelectItem><SelectItem value="remove">Remove</SelectItem></SelectContent>
          </Select>
          <span className="text-muted-foreground">the tag</span>
          <Input className="dashboard-input h-10 w-[220px]" value={step.tag} maxLength={60} placeholder="e.g. interested" onChange={(e) => onChange({ ...step, tag: e.target.value })} />
        </div>
      ) : null}

      {step.type === "end" ? <p className="text-[13.5px] text-muted-foreground">The customer leaves the journey here and gets no more messages from it.</p> : null}
    </div>
  );
}

function SendEditor({ step, ctx, onChange }: { step: Extract<JourneyStep, { type: "send" }>; ctx: Ctx; onChange: (s: JourneyStep) => void }) {
  const t = ctx.templates.find((x) => x.id === step.templateId);
  const sum = t ? summarizeComponents(t.components) : null;
  return (
    <div className="space-y-4">
      <TemplateSelect templates={ctx.templates} value={step.templateId} onChange={(id) => onChange({ ...step, templateId: id, mapping: {}, headerMediaUrl: "" })} />
      {sum ? (
        <TemplateValuesEditor summary={sum} mapping={step.mapping} onMapping={(m) => onChange({ ...step, mapping: m })} mediaUrl={step.headerMediaUrl ?? ""} onMediaUrl={(v) => onChange({ ...step, headerMediaUrl: v })} customFields={ctx.customFields} />
      ) : null}
    </div>
  );
}

/** The whole journey as an indented outline (the review step). */
function Outline({ steps, templates, depth = 0 }: { steps: JourneyStep[]; templates: ApprovedTemplate[]; depth?: number }) {
  return (
    <ol className={cn("space-y-1.5 text-[14px]", depth > 0 && "ml-5 mt-1.5 border-l-2 border-border pl-3")}>
      {steps.map((s) => (
        <li key={s.id}>
          {s.type === "send" ? <span>↓ send <b>{templates.find((t) => t.id === s.templateId)?.name ?? "…"}</b></span> : null}
          {s.type === "wait" ? <span className="text-muted-foreground">↓ wait {describeHours(s.hours)}</span> : null}
          {s.type === "tag" ? <span>↓ {s.action === "add" ? "add" : "remove"} the tag <b>{s.tag || "…"}</b></span> : null}
          {s.type === "end" ? <span className="text-muted-foreground">■ end</span> : null}
          {s.type === "wait_for" ? (
            <>
              <span>↓ wait up to <b>{describeHours(s.hours)}</b> for the customer to <b>{describeReaction(s.condition)}</b></span>
              <p className="mt-1 text-[13px] font-semibold text-emerald-700 dark:text-emerald-400">If they do:</p>
              {s.yes.length ? <Outline steps={s.yes} templates={templates} depth={depth + 1} /> : <p className="ml-5 text-[13px] text-muted-foreground">nothing more</p>}
              <p className="mt-1 text-[13px] font-semibold text-orange-700 dark:text-orange-400">If they don&apos;t:</p>
              {s.no.length ? <Outline steps={s.no} templates={templates} depth={depth + 1} /> : <p className="ml-5 text-[13px] text-muted-foreground">nothing more</p>}
            </>
          ) : null}
          {s.type === "branch" ? (
            <>
              <span>↓ if the customer <b>{describeCondition(s.condition)}</b></span>
              <p className="mt-1 text-[13px] font-semibold text-emerald-700 dark:text-emerald-400">Yes:</p>
              {s.yes.length ? <Outline steps={s.yes} templates={templates} depth={depth + 1} /> : <p className="ml-5 text-[13px] text-muted-foreground">nothing more</p>}
              <p className="mt-1 text-[13px] font-semibold text-orange-700 dark:text-orange-400">No:</p>
              {s.no.length ? <Outline steps={s.no} templates={templates} depth={depth + 1} /> : <p className="ml-5 text-[13px] text-muted-foreground">nothing more</p>}
            </>
          ) : null}
        </li>
      ))}
    </ol>
  );
}

export function JourneyWizard({ templates, customFields, lists, initial }: Props) {
  const router = useRouter();
  const [step, setStep] = useState(1);
  const [name, setName] = useState(initial?.name ?? "");
  const [cfg, setCfg] = useState<JourneyConfig>(initial?.config ?? emptyJourneyConfig());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [shown, setShown] = useState<Record<number, boolean>>({});
  const set = (patch: Partial<JourneyConfig>) => { setError(null); setCfg((c) => ({ ...c, ...patch })); };

  const all = flattenJourney(cfg.steps);
  const ctx: Ctx = {
    templates,
    customFields,
    sendNo: new Map(all.filter((s) => s.type === "send").map((s, i) => [s.id, i + 1])),
    total: all.length,
  };

  const problems: Record<number, string[]> = { 1: [], 2: [], 3: [] };
  if (!name.trim()) problems[1].push("Give the journey a name.");
  if (!cfg.tag.trim()) problems[1].push("Choose the list that starts the journey.");
  problems[2].push(...validateJourneyConfig(cfg).filter((m) => !/list that starts/.test(m)));
  for (const s of all) {
    if (s.type !== "send") continue;
    const t = templates.find((x) => x.id === s.templateId);
    if (!t) continue;
    const sum = summarizeComponents(t.components);
    const no = ctx.sendNo.get(s.id);
    for (const sl of mappingSlots(sum)) {
      const v = s.mapping[sl.key]?.value?.trim();
      if (!v) { if (!sl.optional) problems[2].push(`Message ${no}: choose a value for “${sl.label}”.`); }
      else if (sl.kind === "link" && !/^https:\/\/\S+\.\S+/.test(v)) problems[2].push(`Message ${no}: “${sl.label}” needs a full address starting with https://`);
    }
    if (["IMAGE", "VIDEO", "DOCUMENT"].includes(sum.headerFormat) && !/^https:\/\/\S+\.\S+/.test((s.headerMediaUrl ?? "").trim())) {
      problems[2].push(`Message ${no}: paste the public https:// link of the header file.`);
    }
  }
  const completed = [1, 2].filter((s) => problems[s].length === 0);

  function go(target: number) {
    if (target > step) {
      for (let s = step; s < target; s++) {
        if (problems[s]?.length) { setShown((p) => ({ ...p, [s]: true })); setStep(s); return; }
      }
    }
    setStep(target);
  }

  async function save(activate: boolean) {
    const first = [1, 2].find((s) => problems[s].length > 0);
    if (activate && first) { setShown({ 1: true, 2: true }); setStep(first); return; }
    setBusy(true);
    const r = await saveJourneyAction({ automationId: initial?.id, name, config: cfg, activate });
    setBusy(false);
    if ("error" in r) return void setError(r.error);
    toast.success(activate ? "Journey is on." : "Draft saved.");
    router.push("/dashboard/marketing/whatsapp/automations");
    router.refresh();
  }

  const errs = (s: number) => shown[s] && problems[s].length ? (
    <Alert variant="destructive" className="mb-4"><AlertTitle>Please fix this first</AlertTitle><AlertDescription><ul className="list-disc pl-5">{[...new Set(problems[s])].map((m) => <li key={m}>{m}</li>)}</ul></AlertDescription></Alert>
  ) : null;

  return (
    <WizardShell
      title="Journey"
      subtitle={name || "Not started yet"}
      breadcrumbRoot="Journey"
      steps={STEPS}
      current={step}
      completed={completed}
      onSelect={go}
      onBack={() => setStep((s) => Math.max(1, s - 1))}
      onNext={() => go(step + 1)}
      busy={busy}
      exitHref="/dashboard/marketing/whatsapp/automations"
      extraAction={<button type="button" className="btn-secondary" disabled={busy} onClick={() => void save(false)}><Save className="size-3.5" aria-hidden /> Save draft</button>}
      finalAction={<button type="button" className="btn-accent" disabled={busy} onClick={() => void save(true)}><Play className="size-3.5" aria-hidden /> {busy ? "Saving…" : "Start journey"}</button>}
    >
      {error ? <Alert variant="destructive" className="mb-4"><AlertTitle>That didn&apos;t work</AlertTitle><AlertDescription>{error}</AlertDescription></Alert> : null}

      {step === 1 ? (
        <>
          <StepIntro title="What starts it?" description="A journey sends messages over time to everyone who joins a list, and can take a different path depending on what the customer does - for example a welcome series that follows up only with people who didn't tap the button." />
          {errs(1)}
          <StepCard num={1} title="Name"><Input className="dashboard-input max-w-[420px]" value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. New lead welcome" /></StepCard>
          <StepCard num={2} title="When a customer is added to this list" hint="Lists come from your contacts (import into a list, or add a tag). Only customers who opted in are enrolled.">
            {lists.length === 0 ? <p className="mb-2 text-sm text-muted-foreground">You have no lists yet - import contacts into a list first, or type a name below.</p> : null}
            <div className="mb-3 flex flex-wrap gap-2">
              {lists.map((l) => (
                <button key={l.tag} type="button" onClick={() => set({ tag: l.tag })} className={cn("rounded-full border px-3.5 py-1.5 text-[13.5px]", cfg.tag === l.tag ? "border-[var(--accent)] bg-[var(--accent-soft)] font-semibold" : "border-[var(--border)] hover:bg-[var(--bg-hover)]")}>{l.tag} <span className="text-muted-foreground">({l.count})</span></button>
              ))}
            </div>
            <Input className="dashboard-input max-w-[320px]" value={cfg.tag} onChange={(e) => set({ tag: e.target.value })} placeholder="or type a list name" />
          </StepCard>
          <StepCard num={3} title="People already in the list">
            <label className="flex max-w-[560px] items-start gap-2 text-[13.5px]">
              <Checkbox className="mt-0.5" checked={cfg.enrolExisting} onCheckedChange={(v) => set({ enrolExisting: v === true })} />
              <span>Also start the journey for people who are already in this list. {cfg.enrolExisting ? <b>They will all start as soon as you switch it on.</b> : "Leave this off to include only people added or updated after you start."}</span>
            </label>
          </StepCard>
        </>
      ) : null}

      {step === 2 ? (
        <>
          <StepIntro title="Build the journey" description={`Add steps from top to bottom. A “wait for a reaction” or an “if / else” splits the journey into a “yes” path and a “no” path. Up to ${MAX_JOURNEY_STEPS} steps in all.`} />
          {errs(2)}
          <StepList steps={cfg.steps} onChange={(steps) => set({ steps })} ctx={ctx} depth={0} />
        </>
      ) : null}

      {step === 3 ? (
        <>
          <StepIntro title="Review and start" description="Check the journey. You can pause it or change it at any time." />
          <StepCard title="Journey">
            <p className="mb-2 text-[14px]"><b>Customer is added to “{cfg.tag || "…"}”</b>{cfg.enrolExisting ? " (and everyone already in it)" : ""}</p>
            <Outline steps={cfg.steps} templates={templates} />
          </StepCard>
          <Alert>
            <AlertTitle>Good to know</AlertTitle>
            <AlertDescription>
              Customers who opted out never receive it, and anyone who replies STOP leaves the journey. Meta bills each message to your WhatsApp account. Each message has its own report, and the journey has a report showing how many customers took each path. If you remove a step while customers are on it, they leave the journey.
            </AlertDescription>
          </Alert>
        </>
      ) : null}
    </WizardShell>
  );
}
