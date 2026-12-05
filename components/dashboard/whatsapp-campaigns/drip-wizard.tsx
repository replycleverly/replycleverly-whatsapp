"use client";

import { Play, Plus, Save, Trash2 } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";

import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { saveDripAction } from "@/lib/whatsapp-campaigns/automation-actions";
import { describeDelay, emptyDripConfig, MAX_DRIP_STEPS, validateDripConfig, type DripConfig, type DripStep } from "@/lib/whatsapp-campaigns/automation-config";
import { summarizeComponents } from "@/lib/whatsapp-campaigns/template-schema";
import { mappingSlots } from "@/lib/whatsapp-campaigns/variables";
import { cn } from "@/lib/utils";

import { TemplateSelect, TemplateValuesEditor, type ApprovedTemplate } from "./values-editor";
import { StepCard, StepIntro, WizardShell } from "./wizard-shell";

const STEPS = [
  { id: 1, label: "Start" },
  { id: 2, label: "Messages" },
  { id: 3, label: "Rules" },
  { id: 4, label: "Review & start" },
];

type Props = {
  templates: ApprovedTemplate[];
  customFields: string[];
  lists: { tag: string; count: number }[];
  initial?: { id: string; name: string; config: DripConfig } | null;
};

export function DelayInput({ hours, onChange }: { hours: number; onChange: (h: number) => void }) {
  const unit = hours > 0 && hours % 24 === 0 ? "days" : "hours";
  const value = unit === "days" ? hours / 24 : hours;
  return (
    <div className="flex items-center gap-2">
      <Input type="number" min={0} className="dashboard-input w-[90px]" value={value} onChange={(e) => onChange(Math.max(0, Number(e.target.value) || 0) * (unit === "days" ? 24 : 1))} />
      <Select value={unit} onValueChange={(u) => onChange(u === "days" ? value * 24 : value)}>
        <SelectTrigger className="dashboard-input h-10 w-[110px]"><SelectValue /></SelectTrigger>
        <SelectContent><SelectItem value="hours">hours</SelectItem><SelectItem value="days">days</SelectItem></SelectContent>
      </Select>
    </div>
  );
}

export function DripWizard({ templates, customFields, lists, initial }: Props) {
  const router = useRouter();
  const [step, setStep] = useState(1);
  const [name, setName] = useState(initial?.name ?? "");
  const [cfg, setCfg] = useState<DripConfig>(initial?.config ?? emptyDripConfig());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [shown, setShown] = useState<Record<number, boolean>>({});
  const set = (patch: Partial<DripConfig>) => { setError(null); setCfg((c) => ({ ...c, ...patch })); };
  const setStepAt = (i: number, patch: Partial<DripStep>) => set({ steps: cfg.steps.map((s, j) => (j === i ? { ...s, ...patch } : s)) });

  const problems: Record<number, string[]> = { 1: [], 2: [], 3: [], 4: [] };
  if (!name.trim()) problems[1].push("Give the sequence a name.");
  if (!cfg.tag.trim()) problems[1].push("Choose the list that starts the sequence.");
  problems[2].push(...validateDripConfig(cfg).filter((m) => /^Message|at least one|at most/.test(m)));
  cfg.steps.forEach((s, i) => {
    const t = templates.find((x) => x.id === s.templateId);
    if (!t) return;
    const sum = summarizeComponents(t.components);
    for (const sl of mappingSlots(sum)) {
      const v = s.mapping[sl.key]?.value?.trim();
      if (!v) { if (!sl.optional) problems[2].push(`Message ${i + 1}: choose a value for “${sl.label}”.`); }
      else if (sl.kind === "link" && !/^https:\/\/\S+\.\S+/.test(v)) problems[2].push(`Message ${i + 1}: “${sl.label}” needs a full address starting with https://`);
    }
    if (["IMAGE", "VIDEO", "DOCUMENT"].includes(sum.headerFormat) && !/^https:\/\/\S+\.\S+/.test((s.headerMediaUrl ?? "").trim())) {
      problems[2].push(`Message ${i + 1}: paste the public https:// link of the header file.`);
    }
  });
  const completed = [1, 2, 3].filter((s) => problems[s].length === 0);

  function go(target: number) {
    if (target > step) {
      for (let s = step; s < target; s++) {
        if (problems[s]?.length) { setShown((p) => ({ ...p, [s]: true })); setStep(s); return; }
      }
    }
    setStep(target);
  }

  async function save(activate: boolean) {
    const first = [1, 2, 3].find((s) => problems[s].length > 0);
    if (activate && first) { setShown({ 1: true, 2: true, 3: true }); setStep(first); return; }
    setBusy(true);
    const r = await saveDripAction({ automationId: initial?.id, name, config: cfg, activate });
    setBusy(false);
    if ("error" in r) return void setError(r.error);
    toast.success(activate ? "Sequence is on." : "Draft saved.");
    router.push("/dashboard/marketing/whatsapp/automations");
    router.refresh();
  }

  const errs = (s: number) => shown[s] && problems[s].length ? (
    <Alert variant="destructive" className="mb-4"><AlertTitle>Please fix this first</AlertTitle><AlertDescription><ul className="list-disc pl-5">{problems[s].map((m) => <li key={m}>{m}</li>)}</ul></AlertDescription></Alert>
  ) : null;

  return (
    <WizardShell
      title="Drip sequence"
      subtitle={name || "Not started yet"}
      breadcrumbRoot="Drip sequence"
      steps={STEPS}
      current={step}
      completed={completed}
      onSelect={go}
      onBack={() => setStep((s) => Math.max(1, s - 1))}
      onNext={() => go(step + 1)}
      busy={busy}
      exitHref="/dashboard/marketing/whatsapp/automations"
      extraAction={<button type="button" className="btn-secondary" disabled={busy} onClick={() => void save(false)}><Save className="size-3.5" aria-hidden /> Save draft</button>}
      finalAction={<button type="button" className="btn-accent" disabled={busy} onClick={() => void save(true)}><Play className="size-3.5" aria-hidden /> {busy ? "Saving…" : "Start sequence"}</button>}
    >
      {error ? <Alert variant="destructive" className="mb-4"><AlertTitle>That didn&apos;t work</AlertTitle><AlertDescription>{error}</AlertDescription></Alert> : null}

      {step === 1 ? (
        <>
          <StepIntro title="What starts it?" description="A drip sequence sends a series of messages over time to everyone who joins a list - for example a welcome series for new leads." />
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
              <span>Also start the sequence for people who are already in this list. {cfg.enrolExisting ? <b>They will all receive message 1 as soon as you start.</b> : "Leave this off to include only people added or updated after you start."}</span>
            </label>
          </StepCard>
        </>
      ) : null}

      {step === 2 ? (
        <>
          <StepIntro title="The messages" description={`Add up to ${MAX_DRIP_STEPS} messages. Each waits, then sends. Waiting counts from the previous message.`} />
          {errs(2)}
          {cfg.steps.map((s, i) => {
            const t = templates.find((x) => x.id === s.templateId);
            const sum = t ? summarizeComponents(t.components) : null;
            return (
              <StepCard key={i} num={i + 1} title={`Message ${i + 1}`} hint={i === 0 ? "Sent after the customer joins the list." : `Sent after message ${i}.`}>
                <div className="space-y-4">
                  <div className="flex items-center gap-2 text-[13.5px]">
                    <span className="text-muted-foreground">Wait</span>
                    <DelayInput hours={s.delayHours} onChange={(h) => setStepAt(i, { delayHours: h })} />
                    <span className="text-muted-foreground">then send</span>
                  </div>
                  <TemplateSelect templates={templates} value={s.templateId} onChange={(id) => setStepAt(i, { templateId: id, mapping: {}, headerMediaUrl: "" })} />
                  {sum ? <TemplateValuesEditor summary={sum} mapping={s.mapping} onMapping={(m) => setStepAt(i, { mapping: m })} mediaUrl={s.headerMediaUrl ?? ""} onMediaUrl={(v) => setStepAt(i, { headerMediaUrl: v })} customFields={customFields} /> : null}
                  {cfg.steps.length > 1 ? (
                    <button type="button" className="inline-flex items-center gap-1.5 text-[13px] text-destructive hover:underline" onClick={() => set({ steps: cfg.steps.filter((_, j) => j !== i) })}>
                      <Trash2 className="size-3.5" aria-hidden /> Remove this message
                    </button>
                  ) : null}
                </div>
              </StepCard>
            );
          })}
          {cfg.steps.length < MAX_DRIP_STEPS ? (
            <button type="button" className="btn-secondary" onClick={() => set({ steps: [...cfg.steps, { templateId: "", mapping: {}, delayHours: 48 }] })}>
              <Plus className="size-3.5" aria-hidden /> Add a message
            </button>
          ) : null}
        </>
      ) : null}

      {step === 3 ? (
        <>
          <StepIntro title="When should it stop?" description="Customers who opt out always stop receiving the sequence." />
          <StepCard title="Stop early if the customer…">
            <div className="space-y-3 text-[13.5px]">
              <label className="flex items-start gap-2"><Checkbox className="mt-0.5" checked={cfg.exitOnReply} onCheckedChange={(v) => set({ exitOnReply: v === true })} /><span><b>Replies.</b> Once they write back, your team or AI takes over and the rest of the sequence is skipped. (Recommended)</span></label>
              <label className="flex items-start gap-2"><Checkbox className="mt-0.5" checked={cfg.exitOnClick} onCheckedChange={(v) => set({ exitOnClick: v === true })} /><span><b>Taps a button or link.</b> Stops the sequence once they show interest.</span></label>
              <label className="flex items-start gap-2 opacity-70"><Checkbox className="mt-0.5" checked disabled /><span><b>Opts out (replies STOP).</b> Always on.</span></label>
            </div>
          </StepCard>
        </>
      ) : null}

      {step === 4 ? (
        <>
          <StepIntro title="Review and start" description="Check the timeline. You can pause it or change it at any time." />
          <StepCard title="Timeline">
            <ol className="space-y-2 text-[14px]">
              <li><b>Customer is added to “{cfg.tag || "…"}”</b>{cfg.enrolExisting ? " (and everyone already in it)" : ""}</li>
              {cfg.steps.map((s, i) => (
                <li key={i} className="flex gap-2"><span className="text-muted-foreground">↓ {i === 0 ? describeDelay(s.delayHours) : `after ${describeDelay(s.delayHours)}`}</span><span>send <b>{templates.find((t) => t.id === s.templateId)?.name ?? "…"}</b></span></li>
              ))}
            </ol>
          </StepCard>
          <Alert><AlertTitle>Good to know</AlertTitle><AlertDescription>Customers who opted out never receive it. Meta bills each message to your WhatsApp account. Each message in the sequence has its own report, linked from the Journey Builder page.</AlertDescription></Alert>
        </>
      ) : null}
    </WizardShell>
  );
}
