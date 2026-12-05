"use client";

import { Play, Save } from "lucide-react";
import { useRouter } from "next/navigation";
import { useMemo, useState } from "react";
import { toast } from "sonner";

import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { saveReminderAction } from "@/lib/whatsapp-campaigns/automation-actions";
import { emptyReminderConfig, validateReminderConfig, type ReminderConfig } from "@/lib/whatsapp-campaigns/automation-config";
import { summarizeComponents } from "@/lib/whatsapp-campaigns/template-schema";
import { mappingSlots } from "@/lib/whatsapp-campaigns/variables";
import { cn } from "@/lib/utils";

import { TemplateSelect, TemplateValuesEditor, type ApprovedTemplate } from "./values-editor";
import { StepCard, StepIntro, WizardShell } from "./wizard-shell";

const STEPS = [
  { id: 1, label: "Message" },
  { id: 2, label: "When" },
  { id: 3, label: "Details" },
  { id: 4, label: "Review & start" },
];

type Props = {
  templates: ApprovedTemplate[];
  customFields: string[];
  lists: { tag: string; count: number }[];
  initial?: { id: string; name: string; config: ReminderConfig } | null;
};

export function ReminderWizard({ templates, customFields, lists, initial }: Props) {
  const router = useRouter();
  const tzDefault = useMemo(() => Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC", []);
  const [step, setStep] = useState(1);
  const [name, setName] = useState(initial?.name ?? "");
  const [cfg, setCfg] = useState<ReminderConfig>(initial?.config ?? { ...emptyReminderConfig(), timezone: tzDefault });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const zones = useMemo(() => {
    const all: string[] = typeof Intl.supportedValuesOf === "function" ? Intl.supportedValuesOf("timeZone") : [];
    return all.includes(cfg.timezone) ? all : [cfg.timezone, ...all];
  }, [cfg.timezone]);

  const template = templates.find((t) => t.id === cfg.templateId) ?? null;
  const summary = template ? summarizeComponents(template.components) : null;
  const set = (patch: Partial<ReminderConfig>) => { setError(null); setCfg((c) => ({ ...c, ...patch })); };

  const problems: Record<number, string[]> = { 1: [], 2: [], 3: [], 4: [] };
  if (!name.trim()) problems[1].push("Give the reminder a name.");
  if (!cfg.templateId) problems[1].push("Choose an approved template.");
  const rest = validateReminderConfig(cfg).filter((m) => !/template/i.test(m));
  problems[2].push(...rest);
  if (summary) {
    for (const s of mappingSlots(summary)) {
      const v = cfg.mapping[s.key]?.value?.trim();
      if (!v) { if (!s.optional) problems[3].push(`Choose a value for “${s.label}”.`); }
      else if (s.kind === "link" && !/^https:\/\/\S+\.\S+/.test(v)) problems[3].push(`“${s.label}” needs a full address starting with https://`);
    }
    if (["IMAGE", "VIDEO", "DOCUMENT"].includes(summary.headerFormat) && !/^https:\/\/\S+\.\S+/.test((cfg.headerMediaUrl ?? "").trim())) {
      problems[3].push("Paste the public https:// link of the header file.");
    }
  }
  const completed = [1, 2, 3].filter((s) => problems[s].length === 0);
  const [shown, setShown] = useState<Record<number, boolean>>({});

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
    const r = await saveReminderAction({ automationId: initial?.id, name, config: cfg, activate });
    setBusy(false);
    if ("error" in r) return void setError(r.error);
    toast.success(activate ? "Reminder is on." : "Draft saved.");
    router.push("/dashboard/marketing/whatsapp/automations");
    router.refresh();
  }

  const errs = (s: number) => shown[s] && problems[s].length ? (
    <Alert variant="destructive" className="mb-4"><AlertTitle>Please fix this first</AlertTitle><AlertDescription><ul className="list-disc pl-5">{problems[s].map((m) => <li key={m}>{m}</li>)}</ul></AlertDescription></Alert>
  ) : null;

  return (
    <WizardShell
      title="Date reminder"
      subtitle={name || "Not started yet"}
      breadcrumbRoot="Reminder"
      steps={STEPS}
      current={step}
      completed={completed}
      onSelect={go}
      onBack={() => setStep((s) => Math.max(1, s - 1))}
      onNext={() => go(step + 1)}
      busy={busy}
      exitHref="/dashboard/marketing/whatsapp/automations"
      extraAction={<button type="button" className="btn-secondary" disabled={busy} onClick={() => void save(false)}><Save className="size-3.5" aria-hidden /> Save draft</button>}
      finalAction={<button type="button" className="btn-accent" disabled={busy} onClick={() => void save(true)}><Play className="size-3.5" aria-hidden /> {busy ? "Saving…" : "Start reminder"}</button>}
    >
      {error ? <Alert variant="destructive" className="mb-4"><AlertTitle>That didn&apos;t work</AlertTitle><AlertDescription>{error}</AlertDescription></Alert> : null}

      {step === 1 ? (
        <>
          <StepIntro title="Choose the message" description="A WhatsApp message that goes out automatically on a date stored for each customer - a birthday, a renewal, an appointment." />
          {errs(1)}
          <StepCard num={1} title="Name"><Input className="dashboard-input max-w-[420px]" value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Birthday wishes" /></StepCard>
          <StepCard num={2} title="Template" hint="Only templates Meta has approved can be sent."><TemplateSelect templates={templates} value={cfg.templateId} onChange={(id) => set({ templateId: id, mapping: {}, headerMediaUrl: "" })} /></StepCard>
        </>
      ) : null}

      {step === 2 ? (
        <>
          <StepIntro title="When should it go out?" description="Pick the contact column that holds the date, and the time of day." />
          {errs(2)}
          <StepCard num={1} title="Which date?" hint="A column from your contact import, like birthday or renewal_date. Dates like 2026-12-31 or 31/12/2026 work; without a year (31/12) is fine for yearly reminders.">
            {customFields.length === 0 ? (
              <Alert className="mb-3"><AlertTitle>No date columns yet</AlertTitle><AlertDescription>Import a CSV with a column such as <b>birthday</b>. Extra columns are kept on each contact. You can also type a column name below.</AlertDescription></Alert>
            ) : null}
            <div className="flex flex-wrap items-center gap-2">
              {customFields.length > 0 ? (
                <Select value={customFields.includes(cfg.dateField) ? cfg.dateField : ""} onValueChange={(v) => set({ dateField: v })}>
                  <SelectTrigger className="dashboard-input h-10 w-[230px]"><SelectValue placeholder="Choose a column…" /></SelectTrigger>
                  <SelectContent>{customFields.map((f) => <SelectItem key={f} value={f}>{f}</SelectItem>)}</SelectContent>
                </Select>
              ) : null}
              <Input className="dashboard-input w-[220px]" value={cfg.dateField} onChange={(e) => set({ dateField: e.target.value })} placeholder="or type the column name" />
              <Select value={cfg.dateFormat} onValueChange={(v) => set({ dateFormat: v as "DMY" | "MDY" })}>
                <SelectTrigger className="dashboard-input h-10 w-[230px]"><SelectValue /></SelectTrigger>
                <SelectContent><SelectItem value="DMY">Day first (31/12/2026)</SelectItem><SelectItem value="MDY">Month first (12/31/2026)</SelectItem></SelectContent>
              </Select>
            </div>
            <div className="mt-3 flex flex-wrap items-center gap-2 text-[13px]">
              <span className="text-muted-foreground">Common dates:</span>
              {["birthday", "renewal_date", "appointment_date", "anniversary"].map((f) => (
                <button
                  key={f}
                  type="button"
                  onClick={() => set({ dateField: f })}
                  className={cn("rounded-full border px-3 py-1", cfg.dateField === f ? "border-[var(--accent)] bg-[var(--accent-soft)] font-semibold" : "border-[var(--border)] hover:bg-[var(--bg-hover)]")}
                >
                  {f}
                </button>
              ))}
            </div>
            <p className="mt-2 text-[12.5px] text-muted-foreground">Contacts get these dates when you add them one by one (Contacts → Add contact → Dates) or import a CSV with that column.</p>
          </StepCard>
          <StepCard num={2} title="How often, and how early?">
            <div className="mb-3 flex flex-wrap gap-2">
              {([["yearly", "Every year (birthdays, anniversaries)"], ["once", "Once, on that exact date (renewals, appointments)"]] as const).map(([v, l]) => (
                <button key={v} type="button" onClick={() => set({ repeat: v })} className={cn("rounded-full border px-4 py-1.5 text-[13.5px]", cfg.repeat === v ? "border-[var(--accent)] bg-[var(--accent-soft)] font-semibold" : "border-[var(--border)]")}>{l}</button>
              ))}
            </div>
            <div className="flex items-center gap-2 text-[13.5px]">
              Send
              <Input type="number" min={0} max={60} className="dashboard-input w-[80px]" value={cfg.daysBefore} onChange={(e) => set({ daysBefore: Number(e.target.value) })} />
              day(s) before the date <span className="text-muted-foreground">(0 = on the day)</span>
            </div>
          </StepCard>
          <StepCard num={3} title="Time of day">
            <div className="flex flex-wrap items-center gap-2">
              <Input type="time" className="dashboard-input w-[130px]" value={cfg.sendTime} onChange={(e) => set({ sendTime: e.target.value })} />
              <Select value={cfg.timezone} onValueChange={(v) => set({ timezone: v })}>
                <SelectTrigger className="dashboard-input h-10 w-[260px]"><SelectValue /></SelectTrigger>
                <SelectContent className="max-h-72">{zones.map((z) => <SelectItem key={z} value={z}>{z}</SelectItem>)}</SelectContent>
              </Select>
            </div>
          </StepCard>
          <StepCard num={4} title="Who?" hint="Only customers who opted in are ever messaged. Limit it to a list, or leave it open for everyone.">
            <div className="flex flex-wrap gap-2">
              <button type="button" onClick={() => set({ tags: [] })} className={cn("rounded-full border px-3.5 py-1.5 text-[13.5px]", cfg.tags.length === 0 ? "border-[var(--accent)] bg-[var(--accent-soft)] font-semibold" : "border-[var(--border)]")}>All opted-in contacts</button>
              {lists.map((l) => {
                const on = cfg.tags.includes(l.tag);
                return <button key={l.tag} type="button" onClick={() => set({ tags: on ? cfg.tags.filter((x) => x !== l.tag) : [...cfg.tags, l.tag] })} className={cn("rounded-full border px-3.5 py-1.5 text-[13.5px]", on ? "border-[var(--accent)] bg-[var(--accent-soft)] font-semibold" : "border-[var(--border)]")}>{l.tag} <span className="text-muted-foreground">({l.count})</span></button>;
              })}
            </div>
          </StepCard>
        </>
      ) : null}

      {step === 3 && summary ? (
        <>
          <StepIntro title="Fill in the message details" description="Decide what goes into each blank of the template." />
          {errs(3)}
          <StepCard title="Template values">
            <TemplateValuesEditor summary={summary} mapping={cfg.mapping} onMapping={(m) => set({ mapping: m })} mediaUrl={cfg.headerMediaUrl ?? ""} onMediaUrl={(v) => set({ headerMediaUrl: v })} customFields={customFields} />
          </StepCard>
        </>
      ) : null}

      {step === 4 ? (
        <>
          <StepIntro title="Review and start" description="Check it over. You can pause it or change it at any time." />
          <StepCard title="Summary">
            <dl className="grid max-w-[620px] grid-cols-[150px_1fr] gap-y-2 text-[14px]">
              <dt className="text-muted-foreground">Name</dt><dd className="font-medium">{name || "—"}</dd>
              <dt className="text-muted-foreground">Template</dt><dd className="font-medium">{template?.name ?? "—"}</dd>
              <dt className="text-muted-foreground">Date column</dt><dd className="font-medium">{cfg.dateField || "—"}</dd>
              <dt className="text-muted-foreground">Timing</dt><dd className="font-medium">{cfg.daysBefore === 0 ? "On the day" : `${cfg.daysBefore} day(s) before`}, {cfg.sendTime} ({cfg.timezone}), {cfg.repeat === "yearly" ? "every year" : "once"}</dd>
              <dt className="text-muted-foreground">Who</dt><dd className="font-medium">{cfg.tags.length ? cfg.tags.join(", ") : "All opted-in contacts"}</dd>
            </dl>
          </StepCard>
          <Alert><AlertTitle>How it works</AlertTitle><AlertDescription>Every minute the system checks whose date is today (or that many days ahead), then sends this template once to each opted-in customer. Customers who replied STOP never receive it. Meta bills each message to your WhatsApp account. Results appear on the Journey Builder page.</AlertDescription></Alert>
        </>
      ) : null}
    </WizardShell>
  );
}
