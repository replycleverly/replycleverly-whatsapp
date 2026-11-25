"use client";

import { ArrowDown, ArrowUp, CalendarDays, ChevronDown, ExternalLink, Loader2, Plus, Rocket, Save, Trash2, X } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMemo, useState } from "react";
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
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { getFlowPreviewAction, publishFlowAction, saveFlowAction } from "@/lib/whatsapp-campaigns/flow-actions";
import {
  FLOW_CATEGORIES,
  FLOW_FIELD_TYPES,
  FLOW_LIMITS,
  emptyField,
  emptyFlowForm,
  isChoiceField,
  validateFlowForm,
  type FlowField,
  type FlowFieldType,
  type WaFlowForm,
} from "@/lib/whatsapp-campaigns/flow-schema";
import { cn } from "@/lib/utils";

import { Field, Note, Section } from "./template-fields";
import { ChatPhone } from "./template-preview";

type Props = {
  businessName: string;
  connections: { id: string; label: string; usable: boolean; problem: string | null }[];
  initial: {
    flowId: string;
    form: WaFlowForm;
    status: string;
    problems: string[];
    previewUrl: string | null;
    connectionId: string;
  } | null;
  /** Start from a copy of another form (a new draft). */
  startForm: WaFlowForm | null;
};

const BASE = "/dashboard/marketing/whatsapp";

export function FlowBuilder({ businessName, connections, initial, startForm }: Props) {
  const router = useRouter();
  const [form, setForm] = useState<WaFlowForm>(() => initial?.form ?? startForm ?? emptyFlowForm());
  const [flowId, setFlowId] = useState<string | null>(initial?.flowId ?? null);
  const [status, setStatus] = useState<string>(initial?.status ?? "DRAFT");
  const [problems, setProblems] = useState<string[]>(initial?.problems ?? []);
  const [previewUrl, setPreviewUrl] = useState<string | null>(initial?.previewUrl ?? null);
  const [connectionId, setConnectionId] = useState<string>(initial?.connectionId ?? connections.find((c) => c.usable)?.id ?? connections[0]?.id ?? "");
  const [attempted, setAttempted] = useState(false);
  const [busy, setBusy] = useState<null | "save" | "publish" | "preview">(null);
  const [serverError, setServerError] = useState<string | null>(null);
  const [confirmPublish, setConfirmPublish] = useState(false);

  const locked = status !== "DRAFT";
  const connection = connections.find((c) => c.id === connectionId);
  const { errors } = useMemo(() => validateFlowForm(form), [form]);
  const errorCount = Object.keys(errors).length;
  const show = (k: string) => (attempted || (k === "name" && form.name.length > 0) ? errors[k] : undefined);

  const set = (patch: Partial<WaFlowForm>) => {
    setServerError(null);
    setForm((f) => ({ ...f, ...patch }));
  };
  const setField = (i: number, patch: Partial<FlowField>) => set({ fields: form.fields.map((f, at) => (at === i ? { ...f, ...patch } : f)) });
  const move = (i: number, dir: -1 | 1) => {
    const j = i + dir;
    if (j < 0 || j >= form.fields.length) return;
    const next = [...form.fields];
    [next[i], next[j]] = [next[j], next[i]];
    set({ fields: next });
  };

  async function save(): Promise<string | null> {
    setAttempted(true);
    if (errorCount > 0) {
      toast.error(Object.values(errors)[0]);
      return null;
    }
    if (!connection?.usable) {
      setServerError(connection?.problem ?? "Connect your WhatsApp number first (Integrations).");
      return null;
    }
    setBusy("save");
    const r = await saveFlowAction({ flowId, connectionId, form });
    setBusy(null);
    if ("error" in r) {
      setServerError(r.error);
      return null;
    }
    setFlowId(r.flowId);
    setProblems(r.problems);
    setPreviewUrl(r.previewUrl);
    if (!flowId) router.replace(`${BASE}/flows/builder?id=${r.flowId}`);
    toast.success(r.problems.length ? "Saved, but Meta found a problem. See below." : "Draft saved.");
    return r.flowId;
  }

  async function publish(id: string) {
    setConfirmPublish(false);
    setBusy("publish");
    const r = await publishFlowAction(id);
    setBusy(null);
    if ("error" in r) {
      setServerError(r.error);
      return;
    }
    setStatus(r.status);
    toast.success("Form published. You can now pick it in a Flows template.");
    router.push(`${BASE}/flows`);
  }

  async function tryIt() {
    if (!flowId) return;
    setBusy("preview");
    const r = await getFlowPreviewAction(flowId);
    setBusy(null);
    if ("error" in r) toast.error(r.error);
    else window.open(r.url, "_blank", "noopener,noreferrer");
  }

  const canPublish = !locked && !!flowId && problems.length === 0 && busy === null;

  return (
    <div className="pb-24">
      <div className="mb-4">
        <Link href={`${BASE}/flows`} className="text-[13px] text-muted-foreground hover:underline">← All forms</Link>
        <h1 className="mt-1 font-display text-2xl font-extrabold tracking-tight md:text-3xl">{initial ? "Edit form" : "New form"}</h1>
        <p className="mt-1 max-w-2xl text-sm text-muted-foreground">
          Add the questions. Meta checks the form when you save it. When it looks right, publish it and pick it in a Flows template.
        </p>
      </div>

      {locked ? (
        <div className="mb-4">
          <Note tone="warn">This form is {status === "PUBLISHED" ? "published" : "retired"}, so it can&apos;t be changed. Go back and choose “Make a copy” to edit a copy.</Note>
        </div>
      ) : null}

      <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_340px]">
        <div className="space-y-4">
          <Section num={1} title="Form details" hint="Only you see the name. The title is shown at the top of the form on WhatsApp.">
            <div className="grid gap-4 sm:grid-cols-2">
              <Field name="name" label="Form name" error={show("name")} hint={`${form.name.length}/${FLOW_LIMITS.name}`}>
                <Input className="dashboard-input" value={form.name} disabled={locked} placeholder="e.g. Class sign-up" onChange={(e) => set({ name: e.target.value })} />
              </Field>
              <Field name="title" label="Title bar" error={show("title")} hint={`${form.title.length}/${FLOW_LIMITS.title}`}>
                <Input className="dashboard-input" value={form.title} disabled={locked} placeholder="Your details" onChange={(e) => set({ title: e.target.value })} />
              </Field>
            </div>
            <div className="mt-4 grid gap-4 sm:grid-cols-2">
              <Field label="What is it for?" hint="Helps Meta understand the form.">
                <Select value={form.category} disabled={locked} onValueChange={(v) => set({ category: v as WaFlowForm["category"] })}>
                  <SelectTrigger className="dashboard-input h-10"><SelectValue /></SelectTrigger>
                  <SelectContent>{FLOW_CATEGORIES.map((c) => <SelectItem key={c.value} value={c.value}>{c.label}</SelectItem>)}</SelectContent>
                </Select>
              </Field>
              {connections.length > 1 && !initial ? (
                <Field label="WhatsApp number">
                  <Select value={connectionId} onValueChange={setConnectionId}>
                    <SelectTrigger className="dashboard-input h-10"><SelectValue /></SelectTrigger>
                    <SelectContent>{connections.map((c) => <SelectItem key={c.id} value={c.id}>{c.label}</SelectItem>)}</SelectContent>
                  </Select>
                </Field>
              ) : null}
            </div>
          </Section>

          <Section num={2} title="Introduction" hint="Optional. A heading and a line or two above the questions.">
            <div className="space-y-4">
              <Field name="heading" label="Heading" error={show("heading")} hint={`${form.heading.length}/${FLOW_LIMITS.heading}`}>
                <Input className="dashboard-input" value={form.heading} disabled={locked} placeholder="Join our studio" onChange={(e) => set({ heading: e.target.value })} />
              </Field>
              <Field name="intro" label="Text" error={show("intro")} hint={`${form.intro.length}/${FLOW_LIMITS.intro}`}>
                <textarea className="dashboard-input min-h-[70px] w-full rounded-lg border px-3 py-2 text-sm" value={form.intro} disabled={locked} placeholder="Tell us a little about you." onChange={(e) => set({ intro: e.target.value })} />
              </Field>
            </div>
          </Section>

          <Section num={3} title="Questions" hint={`Up to ${FLOW_LIMITS.maxFields}. The answers come back to you in the campaign report.`}>
            {show("fields") ? <p className="mb-3 text-[12.5px] font-medium text-red-600">{show("fields")}</p> : null}
            <div className="space-y-3">
              {form.fields.map((f, i) => (
                <div key={f.id} className="rounded-xl border border-[var(--border)] bg-background p-3.5">
                  <div className="mb-3 flex items-center gap-2">
                    <span className="flex size-6 shrink-0 items-center justify-center rounded-full bg-[var(--accent-soft)] text-[12px] font-bold text-[var(--accent)]">{i + 1}</span>
                    <div className="w-[190px] max-w-full">
                      <Select value={f.type} disabled={locked} onValueChange={(v) => setField(i, { type: v as FlowFieldType, options: isChoiceField(v as FlowFieldType) ? (f.options.length ? f.options : ["", ""]) : [] })}>
                        <SelectTrigger className="dashboard-input h-9"><SelectValue /></SelectTrigger>
                        <SelectContent>{FLOW_FIELD_TYPES.map((t) => <SelectItem key={t.value} value={t.value}>{t.label}</SelectItem>)}</SelectContent>
                      </Select>
                    </div>
                    <div className="ml-auto flex items-center gap-1">
                      <button type="button" className="btn-secondary !px-2 !py-1.5" disabled={locked || i === 0} onClick={() => move(i, -1)} aria-label="Move question up"><ArrowUp className="size-3.5" aria-hidden /></button>
                      <button type="button" className="btn-secondary !px-2 !py-1.5" disabled={locked || i === form.fields.length - 1} onClick={() => move(i, 1)} aria-label="Move question down"><ArrowDown className="size-3.5" aria-hidden /></button>
                      <button type="button" className="btn-secondary !px-2.5 !py-1.5 text-[13px]" disabled={locked} onClick={() => set({ fields: form.fields.filter((_, at) => at !== i) })}><Trash2 className="size-3.5" aria-hidden /> Remove</button>
                    </div>
                  </div>
                  <div className="grid gap-3 sm:grid-cols-2">
                    <Field name={`field.${i}.label`} label="Question" error={show(`field.${i}.label`)}>
                      <Input className="dashboard-input" value={f.label} disabled={locked} placeholder="e.g. Full name" onChange={(e) => setField(i, { label: e.target.value })} />
                    </Field>
                    <Field name={`field.${i}.helper`} label="Hint (optional)" error={show(`field.${i}.helper`)}>
                      <Input className="dashboard-input" value={f.helper} disabled={locked} placeholder="Shown under the question" onChange={(e) => setField(i, { helper: e.target.value })} />
                    </Field>
                  </div>
                  {isChoiceField(f.type) ? (
                    <div className="mt-3" data-field={`field.${i}.options`}>
                      <p className="mb-1.5 text-[13px] font-semibold">Options</p>
                      <div className="space-y-1.5">
                        {f.options.map((o, oi) => (
                          <div key={oi} className="flex items-center gap-1.5">
                            <Input className="dashboard-input h-9" value={o} disabled={locked} placeholder={`Option ${oi + 1}`} onChange={(e) => setField(i, { options: f.options.map((x, at) => (at === oi ? e.target.value : x)) })} />
                            <button type="button" className="btn-secondary !px-2 !py-1.5" disabled={locked || f.options.length <= 2} onClick={() => setField(i, { options: f.options.filter((_, at) => at !== oi) })} aria-label="Remove option"><X className="size-3.5" aria-hidden /></button>
                          </div>
                        ))}
                      </div>
                      <button type="button" className="btn-secondary mt-2 !px-3 !py-1.5 text-[13px]" disabled={locked || f.options.length >= FLOW_LIMITS.maxOptions} onClick={() => setField(i, { options: [...f.options, ""] })}><Plus className="size-3.5" aria-hidden /> Add option</button>
                      {show(`field.${i}.options`) ? <p className="mt-1.5 text-[12.5px] font-medium text-red-600">{show(`field.${i}.options`)}</p> : null}
                    </div>
                  ) : null}
                  <label className="mt-3 inline-flex cursor-pointer items-center gap-2 text-[13px]">
                    <Checkbox checked={f.required} disabled={locked} onCheckedChange={(v) => setField(i, { required: v === true })} /> Required
                  </label>
                </div>
              ))}
            </div>
            {!locked ? (
              <div className="mt-4">
                <p className="mb-2 text-[13px] font-semibold">Add a question</p>
                <div className="flex flex-wrap gap-2">
                  {FLOW_FIELD_TYPES.map((t) => (
                    <button key={t.value} type="button" title={t.hint} disabled={form.fields.length >= FLOW_LIMITS.maxFields} onClick={() => set({ fields: [...form.fields, emptyField(t.value)] })}
                      className="inline-flex items-center gap-1.5 rounded-full border border-[var(--border)] px-3.5 py-1.5 text-[13px] font-medium transition-colors hover:border-[var(--accent)] hover:bg-[var(--bg-hover)] disabled:opacity-50">
                      <Plus className="size-3.5" aria-hidden /> {t.label}
                    </button>
                  ))}
                </div>
              </div>
            ) : null}
          </Section>

          <Section num={4} title="Send button" hint="The button at the bottom of the form that sends the answers.">
            <div className="max-w-[360px]">
              <Field name="submitLabel" label="Button text" error={show("submitLabel")} hint={`${form.submitLabel.length}/${FLOW_LIMITS.submit}`}>
                <Input className="dashboard-input" value={form.submitLabel} disabled={locked} onChange={(e) => set({ submitLabel: e.target.value })} />
              </Field>
            </div>
          </Section>

          {problems.length > 0 ? (
            <div className="rounded-2xl border border-amber-500/40 bg-amber-500/10 p-4 text-[13.5px]">
              <p className="font-semibold">Meta found a problem with this form</p>
              <ul className="mt-1 list-disc space-y-0.5 pl-5">{problems.map((p) => <li key={p}>{p}</li>)}</ul>
              <p className="mt-1.5 text-muted-foreground">Fix it above and save again.</p>
            </div>
          ) : null}
          {serverError ? <p className="rounded-xl border border-red-500/30 bg-red-500/10 p-3 text-[13.5px] font-medium text-red-700 dark:text-red-400" role="alert">{serverError}</p> : null}
        </div>

        <aside className="lg:sticky lg:top-2 lg:self-start">
          <div className="rounded-2xl border border-[var(--border)] bg-[var(--bg-elevated)] p-4">
            <div className="mb-3 flex items-center justify-between">
              <span className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground">Live preview</span>
              <span className="text-[11px] text-muted-foreground">Updates as you type</span>
            </div>
            <ChatPhone businessName={businessName}>
              <FlowFormPreview form={form} />
            </ChatPhone>
            <p className="mt-3 text-center text-[12px] text-muted-foreground">A sample of the form. WhatsApp draws the real one.</p>
            {previewUrl ? (
              <button type="button" onClick={tryIt} disabled={busy !== null} className="btn-secondary mt-3 w-full justify-center">
                {busy === "preview" ? <Loader2 className="size-3.5 animate-spin" aria-hidden /> : <ExternalLink className="size-3.5" aria-hidden />} Try the saved form (Meta preview)
              </button>
            ) : null}
          </div>
        </aside>
      </div>

      <div className="fixed inset-x-0 bottom-0 z-30 border-t border-[var(--border)] bg-background/95 px-4 py-3 backdrop-blur md:left-[var(--sidebar-width,0px)]">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-3">
          <span className={cn("text-[13px]", attempted && errorCount ? "font-medium text-amber-700" : "text-muted-foreground")}>
            {attempted && errorCount ? `${errorCount} thing${errorCount > 1 ? "s" : ""} to fix` : flowId ? "Saved as a draft on Meta" : "Not saved yet"}
          </span>
          <div className="flex items-center gap-2">
            <button type="button" className="btn-secondary" disabled={locked || busy !== null} onClick={() => void save()}>
              {busy === "save" ? <Loader2 className="size-3.5 animate-spin" aria-hidden /> : <Save className="size-3.5" aria-hidden />} Save draft
            </button>
            <button type="button" className="btn-accent" disabled={locked ? true : busy !== null || (!!flowId && problems.length > 0)} onClick={() => (flowId ? setConfirmPublish(true) : void save())} title={canPublish ? undefined : "Save the draft first"}>
              {busy === "publish" ? <Loader2 className="size-3.5 animate-spin" aria-hidden /> : <Rocket className="size-3.5" aria-hidden />} {flowId ? "Publish…" : "Save to publish"}
            </button>
          </div>
        </div>
      </div>

      <AlertDialog open={confirmPublish} onOpenChange={setConfirmPublish}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Publish this form?</AlertDialogTitle>
            <AlertDialogDescription>
              Your latest changes are saved first. Once published, customers can open it from a template, and it can&apos;t be changed:
              to change it later you make a copy.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Not yet</AlertDialogCancel>
            <AlertDialogAction
              onClick={async () => {
                const id = await save();
                if (id) await publish(id);
              }}
            >
              Publish
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

/** How the form looks on a phone (our own stand-in; the real one is drawn by WhatsApp). */
function FlowFormPreview({ form }: { form: WaFlowForm }) {
  return (
    <div className="overflow-hidden rounded-2xl bg-white text-[12px] text-[#111b21] shadow-md">
      <div className="border-b border-[#e9edef] px-3 py-2 text-center text-[13px] font-semibold">{form.title || "Your details"}</div>
      <div className="max-h-[420px] space-y-2.5 overflow-y-auto p-3">
        {form.heading ? <p className="text-[14px] font-bold">{form.heading}</p> : null}
        {form.intro ? <p className="text-[#54656f]">{form.intro}</p> : null}
        {form.fields.map((f) => (
          <div key={f.id}>
            {f.type === "dropdown" ? (
              <div className="flex items-center justify-between rounded-md border border-[#d1d7db] px-2.5 py-1.5">
                <div>
                  <p className="text-[10px] text-[#667781]">{f.label || "Question"}{f.required ? " *" : ""}</p>
                  <p className="text-[#8696a0]">Choose…</p>
                </div>
                <ChevronDown className="size-4 text-[#667781]" aria-hidden />
              </div>
            ) : f.type === "radio" || f.type === "checkbox" ? (
              <div>
                <p className="mb-1 text-[11px] font-semibold">{f.label || "Question"}{f.required ? " *" : ""}</p>
                {(f.options.length ? f.options : ["Option 1", "Option 2"]).map((o, i) => (
                  <div key={i} className="flex items-center gap-2 py-0.5">
                    <span className={cn("size-3.5 shrink-0 border border-[#8696a0]", f.type === "radio" ? "rounded-full" : "rounded-[3px]")} />
                    <span>{o || `Option ${i + 1}`}</span>
                  </div>
                ))}
              </div>
            ) : (
              <div className={cn("rounded-md border border-[#d1d7db] px-2.5 py-1.5", f.type === "textarea" && "pb-5")}>
                <p className="flex items-center justify-between text-[10px] text-[#667781]">
                  <span>{f.label || "Question"}{f.required ? " *" : ""}</span>
                  {f.type === "date" ? <CalendarDays className="size-3.5" aria-hidden /> : null}
                </p>
                <p className="h-4 text-[#b0b8bd]">{f.type === "date" ? "dd/mm/yyyy" : "…"}</p>
              </div>
            )}
            {f.helper ? <p className="mt-0.5 text-[10.5px] text-[#667781]">{f.helper}</p> : null}
          </div>
        ))}
        <div className="rounded-full bg-[#25d366] py-2 text-center font-semibold text-white">{form.submitLabel || "Submit"}</div>
      </div>
    </div>
  );
}
