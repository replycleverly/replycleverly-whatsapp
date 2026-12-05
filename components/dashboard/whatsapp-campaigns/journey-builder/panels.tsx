"use client";

/** The right-hand panel: the journey's settings, what starts it, or the settings of the card that was clicked. */
import { Plus, Trash2, Upload, UserPlus, X } from "lucide-react";
import Link from "next/link";
import { useState, type ReactNode } from "react";

import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import {
  MAX_BUTTON_LABEL,
  MAX_BUTTON_PATHS,
  MAX_DAYS_BEFORE_START,
  MAX_DESCRIPTION,
  MAX_NOTE_LENGTH,
  MIN_BUTTON_PATHS,
  buttonPaths,
  cleanKeywords,
  defaultDateStart,
  startOf,
  type ButtonsStep,
  type Condition,
  type JourneyConfig,
  type JourneyStart,
  type JourneyStep,
  type ReactionCondition,
} from "@/lib/whatsapp-campaigns/journey-config";
import { summarizeComponents } from "@/lib/whatsapp-campaigns/template-schema";
import { cn } from "@/lib/utils";

import { DelayInput } from "../drip-wizard";
import { TemplateSelect, TemplateValuesEditor, type ApprovedTemplate } from "../values-editor";
import { PALETTE, hasCards, hasForm, journeyTemplate, kindOf, stepProblem } from "./meta";

export type ConnectionOption = { id: string; label: string; usable: boolean; problem?: string | null };

const FIELD = "dashboard-input w-full";
const SELECT = "dashboard-input h-10 w-full";

export function PanelShell({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  return (
    <aside className="absolute inset-y-0 right-0 z-20 flex w-[340px] max-w-full flex-col border-l border-border bg-[var(--bg-elevated)] shadow-lg md:static md:shadow-none">
      <div className="flex items-center justify-between gap-2 border-b border-border px-4 py-3">
        <h2 className="font-display text-[15px] font-bold">{title}</h2>
        <button type="button" onClick={onClose} aria-label="Close" className="rounded-md p-1 text-muted-foreground hover:bg-[var(--bg-hover)]">
          <X className="size-4" aria-hidden />
        </button>
      </div>
      <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-4">{children}</div>
    </aside>
  );
}

function Field({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <div className="space-y-1.5">
      <span className="block text-[13px] font-semibold">{label}</span>
      {children}
      {hint ? <p className="text-[12px] text-muted-foreground">{hint}</p> : null}
    </div>
  );
}

function Toggle({ label, hint, checked, onChange }: { label: string; hint?: string; checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <label className="flex items-start justify-between gap-3">
      <span className="text-[13px]">
        <span className="font-semibold">{label}</span>
        {hint ? <span className="block text-[12px] text-muted-foreground">{hint}</span> : null}
      </span>
      <Switch checked={checked} onCheckedChange={onChange} />
    </label>
  );
}

/* ───────────────────────────── journey settings ───────────────────────────── */

export function SettingsPanel({
  name,
  onName,
  config,
  set,
  connections,
  onClose,
}: {
  name: string;
  onName: (v: string) => void;
  config: JourneyConfig;
  set: (patch: Partial<JourneyConfig>) => void;
  connections: ConnectionOption[];
  onClose: () => void;
}) {
  const zones = Intl.supportedValuesOf("timeZone");
  const timezone = config.timezone || "UTC";
  const hours = !!(config.sendFrom || config.sendTo);
  const startType = startOf(config).type;

  return (
    <PanelShell title="Journey settings" onClose={onClose}>
      <Field label="Name (required)">
        <Input className={FIELD} value={name} maxLength={120} placeholder="e.g. New lead welcome" onChange={(e) => onName(e.target.value)} />
      </Field>
      <Field label="Description">
        <Textarea className={FIELD} rows={2} value={config.description ?? ""} maxLength={MAX_DESCRIPTION} placeholder="What is this journey for?" onChange={(e) => set({ description: e.target.value })} />
      </Field>
      <Field label="Start date and time" hint="Empty = starts as soon as you publish.">
        <input type="datetime-local" className={cn(FIELD, "h-10 rounded-lg px-3 text-[13.5px]")} value={config.startAt ?? ""} onChange={(e) => set({ startAt: e.target.value })} />
      </Field>
      <Field label="End date and time (optional)">
        <input type="datetime-local" className={cn(FIELD, "h-10 rounded-lg px-3 text-[13.5px]")} value={config.endAt ?? ""} onChange={(e) => set({ endAt: e.target.value })} />
      </Field>
      {config.endAt ? (
        <Field label="When it ends">
          <Select value={config.onEnd ?? "stop"} onValueChange={(v) => set({ onEnd: v === "finish" ? "finish" : "stop" })}>
            <SelectTrigger className={SELECT}><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="stop">Stop everyone</SelectItem>
              <SelectItem value="finish">Let those inside finish</SelectItem>
            </SelectContent>
          </Select>
        </Field>
      ) : null}
      <Field label="Time zone">
        <Select value={timezone} onValueChange={(v) => set({ timezone: v })}>
          <SelectTrigger className={SELECT}><SelectValue /></SelectTrigger>
          <SelectContent className="max-h-72">
            {(zones.includes(timezone) ? zones : [timezone, ...zones]).map((z) => <SelectItem key={z} value={z}>{z}</SelectItem>)}
          </SelectContent>
        </Select>
      </Field>
      <Field label="WhatsApp number" hint="Only this number's templates are offered.">
        <Select value={config.connectionId || "any"} onValueChange={(v) => set({ connectionId: v === "any" ? "" : v })}>
          <SelectTrigger className={SELECT}><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="any">Decided by the templates</SelectItem>
            {connections.map((c) => <SelectItem key={c.id} value={c.id}>{c.label}{c.usable ? "" : " (needs attention)"}</SelectItem>)}
          </SelectContent>
        </Select>
      </Field>

      <div className="space-y-3 border-t border-border pt-4">
        <Toggle label="Sending hours" hint="Outside these hours, messages wait." checked={hours} onChange={(on) => set(on ? { sendFrom: "09:00", sendTo: "21:00" } : { sendFrom: "", sendTo: "" })} />
        {hours ? (
          <div className="flex items-center gap-2 text-[13px]">
            <input type="time" aria-label="Send from" className={cn(FIELD, "h-10 rounded-lg px-3")} value={config.sendFrom ?? ""} onChange={(e) => set({ sendFrom: e.target.value })} />
            <span>to</span>
            <input type="time" aria-label="Send until" className={cn(FIELD, "h-10 rounded-lg px-3")} value={config.sendTo ?? ""} onChange={(e) => set({ sendTo: e.target.value })} />
          </div>
        ) : null}
        <Toggle label="Stop if the customer replies" hint="Includes button taps." checked={config.stopOnReply === true} onChange={(v) => set({ stopOnReply: v })} />
        <Toggle label="Stop if the customer opens a link" checked={config.stopOnClick === true} onChange={(v) => set({ stopOnClick: v })} />
        {startType !== "date" ? (
          <Toggle
            label="Can enter again"
            hint={startType === "message" ? "Sends the word again after finishing = goes through again." : "Removed from the list and added again = goes through again."}
            checked={config.reentry === true}
            onChange={(v) => set({ reentry: v })}
          />
        ) : null}
      </div>
    </PanelShell>
  );
}

/* ───────────────────────────── what starts it ───────────────────────────── */

/** What changes in the journey when another kind of start is chosen. */
export function startChange(type: JourneyStart["type"]): Partial<JourneyConfig> {
  if (type === "date") return { start: defaultDateStart() };
  // Someone who asks again should normally get the answer again.
  if (type === "message") return { start: { type: "message", keywords: [] }, reentry: true };
  return { start: { type: "list" } };
}

/** Words typed with commas between them. The box keeps what was typed; the journey keeps the words. */
function KeywordInput({ words, onChange }: { words: string[]; onChange: (words: string[]) => void }) {
  const [text, setText] = useState(words.join(", "));
  // Undo, or another start chosen, changes the words from outside.
  const typed = cleanKeywords(text.split(","));
  if (typed.join("\n") !== cleanKeywords(words).join("\n")) setText(words.join(", "));
  return (
    <Input
      className={FIELD}
      value={text}
      placeholder="e.g. price, price list"
      onChange={(e) => {
        setText(e.target.value);
        onChange(cleanKeywords(e.target.value.split(",")));
      }}
    />
  );
}

export function StartPanel({
  config,
  set,
  lists,
  customFields,
  onImport,
  onAddContact,
  onClose,
}: {
  onImport: () => void;
  onAddContact: () => void;
  config: JourneyConfig;
  set: (patch: Partial<JourneyConfig>) => void;
  lists: { tag: string; count: number }[];
  customFields: string[];
  onClose: () => void;
}) {
  const start = startOf(config);
  const setDate = (patch: Partial<ReturnType<typeof defaultDateStart>>) => {
    if (start.type === "date") set({ start: { ...start, ...patch } });
  };

  return (
    <PanelShell title="Start when" onClose={onClose}>
      <Select value={start.type} onValueChange={(v) => set(startChange(v as JourneyStart["type"]))}>
        <SelectTrigger className={SELECT}><SelectValue /></SelectTrigger>
        <SelectContent>
          <SelectItem value="list">A customer joins a list</SelectItem>
          <SelectItem value="date">A date on the contact comes up</SelectItem>
          <SelectItem value="message">A customer sends a message</SelectItem>
        </SelectContent>
      </Select>

      {start.type === "message" ? (
        <>
          <Field label="Their message contains" hint="Separate several words with commas. Capital letters don’t matter.">
            <KeywordInput words={start.keywords} onChange={(keywords) => set({ start: { type: "message", keywords } })} />
          </Field>
          <p className="rounded-[10px] bg-[var(--accent-soft)] p-3 text-[12.5px] leading-snug">
            Starts within about a minute. Without marketing opt-in, they only get messages within 24 hours of their last one. Your AI assistant may reply too.
          </p>
        </>
      ) : null}

      {start.type === "date" ? (
        <>
          <Field label="Which date" hint={customFields.length ? "A column from your imported contacts." : "Import contacts with a date column, such as birthday, first."}>
            <Input className={FIELD} value={start.dateField} placeholder="e.g. birthday" onChange={(e) => setDate({ dateField: e.target.value })} />
            <div className="flex flex-wrap gap-1.5">
              {customFields.map((f) => <Chip key={f} on={start.dateField === f} onClick={() => setDate({ dateField: f })}>{f}</Chip>)}
            </div>
            {start.dateField.trim() && !customFields.includes(start.dateField.trim()) ? (
              <p className="text-[12.5px] text-orange-700 dark:text-orange-300">
                None of your contacts has a “{start.dateField.trim()}” date yet, so nobody would get this. Use “Add one person” or “Import a list” below.
              </p>
            ) : null}
          </Field>
          <Field label="How the date is written">
            <Select value={start.dateFormat} onValueChange={(v) => setDate({ dateFormat: v === "MDY" ? "MDY" : "DMY" })}>
              <SelectTrigger className={SELECT}><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="DMY">Day / month / year</SelectItem>
                <SelectItem value="MDY">Month / day / year</SelectItem>
              </SelectContent>
            </Select>
          </Field>
          <Field label="How often">
            <Select value={start.repeat} onValueChange={(v) => setDate({ repeat: v === "once" ? "once" : "yearly" })}>
              <SelectTrigger className={SELECT}><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="yearly">Every year (birthday, anniversary)</SelectItem>
                <SelectItem value="once">Only once (renewal, expiry)</SelectItem>
              </SelectContent>
            </Select>
          </Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Days before">
              <Input type="number" min={0} max={MAX_DAYS_BEFORE_START} className={FIELD} value={start.daysBefore} onChange={(e) => setDate({ daysBefore: Math.max(0, Math.trunc(Number(e.target.value) || 0)) })} />
            </Field>
            <Field label="At">
              <input type="time" className={cn(FIELD, "h-10 rounded-lg px-3 text-[13.5px]")} value={start.sendTime} onChange={(e) => setDate({ sendTime: e.target.value })} />
            </Field>
          </div>
        </>
      ) : null}

      {start.type !== "message" ? (
      <>
      <Field label={start.type === "list" ? "Which list" : "Only this list (optional)"} hint="Only customers who opted in are included.">
        <Input className={FIELD} value={config.tag} placeholder={start.type === "list" ? "Type or pick a list" : "Everyone"} onChange={(e) => set({ tag: e.target.value })} />
        <div className="flex max-h-40 flex-wrap gap-1.5 overflow-y-auto">
          {lists.map((l) => <Chip key={l.tag} on={config.tag === l.tag} onClick={() => set({ tag: config.tag === l.tag ? "" : l.tag })}>{l.tag} ({l.count})</Chip>)}
        </div>
      </Field>

      <div className="space-y-2 rounded-xl border border-border p-3">
        <p className="text-[13px] font-semibold">Need to add people{start.type === "date" ? " and their dates" : ""}?</p>
        <div className="flex flex-wrap gap-2">
          <button type="button" className="btn-secondary" onClick={onImport}><Upload className="size-3.5" aria-hidden /> Import a list</button>
          <button type="button" className="btn-secondary" onClick={onAddContact}><UserPlus className="size-3.5" aria-hidden /> Add one person</button>
        </div>
        <p className="text-[12px] text-muted-foreground">
          {start.type === "date"
            ? `In your CSV file, add a column called ${start.dateField.trim() || "birthday"}, with dates written like 31/12/1990. The sample file has these columns.`
            : "People imported before you publish only start if you tick the box below."}
        </p>
      </div>
      </>
      ) : null}

      {start.type === "list" ? (
        <label className="flex items-start gap-2 text-[13px]">
          <Checkbox className="mt-0.5" checked={config.enrolExisting} onCheckedChange={(v) => set({ enrolExisting: v === true })} />
          <span>Also include people already in this list. {config.enrolExisting ? <b>They all start as soon as you publish.</b> : "Off = only people added after you publish."}</span>
        </label>
      ) : null}
    </PanelShell>
  );
}

function Chip({ on, onClick, children }: { on: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <button type="button" onClick={onClick} aria-pressed={on} className={cn("rounded-full border px-2.5 py-1 text-[12.5px]", on ? "border-[var(--accent)] bg-[var(--accent-soft)] font-semibold" : "border-[var(--border)] hover:bg-[var(--bg-hover)]")}>
      {children}
    </button>
  );
}

/* ───────────────────────────── one card ───────────────────────────── */

const REACTIONS: { value: ReactionCondition["kind"]; label: string }[] = [
  { value: "reply", label: "replies" },
  { value: "button", label: "taps a button" },
  { value: "link", label: "opens a link" },
  { value: "form", label: "fills in the Flow (form)" },
  { value: "cart", label: "sends a cart" },
];

function ConditionFields({ value, onChange, allowTag }: { value: Condition; onChange: (c: Condition) => void; allowTag?: boolean }) {
  return (
    <div className="space-y-2">
      <Select
        value={value.kind}
        onValueChange={(k) => onChange(k === "tag" ? { kind: "tag", tag: "" } : k === "button" ? { kind: "button", label: "" } : ({ kind: k } as Condition))}
      >
        <SelectTrigger className={SELECT}><SelectValue /></SelectTrigger>
        <SelectContent>
          {REACTIONS.map((r) => <SelectItem key={r.value} value={r.value}>{r.label}</SelectItem>)}
          {allowTag ? <SelectItem value="tag">has a tag</SelectItem> : null}
        </SelectContent>
      </Select>
      {value.kind === "button" ? (
        <Input className={FIELD} value={value.label} maxLength={MAX_BUTTON_LABEL} placeholder="Button text (empty = any button)" onChange={(e) => onChange({ kind: "button", label: e.target.value })} />
      ) : null}
      {value.kind === "tag" ? (
        <Input className={FIELD} value={value.tag} maxLength={60} placeholder="Tag, e.g. VIP" onChange={(e) => onChange({ kind: "tag", tag: e.target.value })} />
      ) : null}
    </div>
  );
}

/** One row per path: the button's text. The "Else" path is always there and needs no row. */
function ButtonFields({ step, buttons, onChange }: { step: ButtonsStep; /** Quick-reply texts of the message above. */ buttons: string[]; onChange: (s: ButtonsStep) => void }) {
  const same = (v: string) => v.trim().toLowerCase();
  const offered = buttons.slice(0, MAX_BUTTON_PATHS);
  const matching = offered.length === step.paths.length && offered.every((b, i) => same(b) === same(step.paths[i].label));
  const full = step.paths.length >= MAX_BUTTON_PATHS;

  /** Renames the paths in order; a path with cards on it is never dropped. */
  function useMessageButtons() {
    const named = offered.map((label, i) => (step.paths[i] ? { ...step.paths[i], label } : buttonPaths([label])[0]));
    const kept = step.paths.slice(offered.length).filter((p) => p.steps.length > 0);
    onChange({ ...step, paths: [...named, ...kept] });
  }

  return (
    <>
      <Field label="Wait up to">
        <DelayInput hours={step.hours} onChange={(hours) => onChange({ ...step, hours })} />
      </Field>
      <Field label="Buttons" hint="Each button gets its own path. No tap in time = Else.">
        {step.paths.map((path, i) => {
          const blocked = step.paths.length <= MIN_BUTTON_PATHS ? "Keep at least one button." : path.steps.length > 0 ? "Delete the cards on this path first." : null;
          return (
            <div key={path.id} className="flex items-center gap-1.5">
              <Input
                className={FIELD}
                aria-label={`Button ${i + 1}`}
                value={path.label}
                maxLength={MAX_BUTTON_LABEL}
                placeholder="Button text, e.g. Book now"
                onChange={(e) => onChange({ ...step, paths: step.paths.map((p) => (p.id === path.id ? { ...p, label: e.target.value } : p)) })}
              />
              <Tooltip>
                <TooltipTrigger asChild>
                  <span>
                    <button
                      type="button"
                      aria-label={`Remove button ${i + 1}`}
                      disabled={!!blocked}
                      onClick={() => onChange({ ...step, paths: step.paths.filter((p) => p.id !== path.id) })}
                      className="rounded-md p-1.5 text-muted-foreground hover:bg-[var(--bg-hover)] disabled:opacity-40"
                    >
                      <X className="size-4" aria-hidden />
                    </button>
                  </span>
                </TooltipTrigger>
                <TooltipContent>{blocked ?? "Remove this button"}</TooltipContent>
              </Tooltip>
            </div>
          );
        })}
        <div className="flex flex-wrap gap-2 pt-1">
          <Tooltip>
            <TooltipTrigger asChild>
              <span>
                <button type="button" className="btn-secondary" disabled={full} onClick={() => onChange({ ...step, paths: [...step.paths, ...buttonPaths([""])] })}>
                  <Plus className="size-3.5" aria-hidden /> Add a button
                </button>
              </span>
            </TooltipTrigger>
            <TooltipContent>{full ? `At most ${MAX_BUTTON_PATHS} buttons.` : "Add another path"}</TooltipContent>
          </Tooltip>
          {offered.length > 0 && !matching ? (
            <button type="button" className="btn-secondary" onClick={useMessageButtons}>Use my message’s buttons</button>
          ) : null}
        </div>
      </Field>
    </>
  );
}

/** What a WhatsApp Flow is and how to get one. The links open in a new tab so the journey stays on screen. */
function FlowHelp() {
  const base = "/dashboard/marketing/whatsapp";
  const link = "font-semibold text-[var(--accent)] hover:underline";
  return (
    <div className="space-y-1.5 rounded-[10px] bg-[var(--accent-soft)] p-3 text-[12.5px] leading-snug">
      <p>A <b>WhatsApp Flow</b> is a small form that opens inside the chat (booking, feedback, sign-up). The customer fills it in without leaving WhatsApp.</p>
      <ol className="list-decimal space-y-1 pl-4">
        <li><Link href={`${base}/flows/builder`} target="_blank" className={link}>Build the Flow</Link> and publish it.</li>
        <li><Link href={`${base}/template-wizard`} target="_blank" className={link}>Make a template</Link> with a Flow button and get it approved.</li>
        <li>Choose that template below.</li>
      </ol>
      <p className="text-muted-foreground">To act on it, add “Wait for a reaction” after this card and pick “fills in the Flow”. Answers are in the message report.</p>
    </div>
  );
}

export function StepPanel({
  step,
  templates,
  customFields,
  connectionId,
  waiting,
  buttons,
  writesIn,
  onChange,
  onDelete,
  onClose,
}: {
  /** Set when this step waits for something no earlier message offers. */
  waiting?: string;
  /** Quick-reply texts of the message above a "Button paths" card. */
  buttons: string[];
  /** The journey starts when someone writes in. */
  writesIn: boolean;
  step: JourneyStep;
  templates: ApprovedTemplate[];
  customFields: string[];
  connectionId?: string;
  onChange: (s: JourneyStep) => void;
  onDelete: () => void;
  onClose: () => void;
}) {
  const meta = PALETTE[kindOf(step)];
  const problem = stepProblem(step, templates, writesIn) ?? waiting;

  let body: ReactNode = null;
  if (step.type === "send") {
    const fits = step.variant === "form" ? hasForm : step.variant === "cards" ? hasCards : () => true;
    const offered = templates.filter((t) => journeyTemplate(t) && fits(t) && (!connectionId || t.connectionId === connectionId));
    const chosen = templates.find((t) => t.id === step.templateId);
    body = (
      <>
        {step.variant === "form" ? <FlowHelp /> : null}
        {step.variant && offered.length === 0 ? (
          <p className="text-[13px] text-muted-foreground">You have no approved {step.variant === "form" ? "template with a Flow button" : "carousel or catalogue template"} yet. Create one on the Templates page.</p>
        ) : (
          <TemplateSelect templates={offered} value={step.templateId} onChange={(id) => onChange({ ...step, templateId: id, mapping: {}, headerMediaUrl: "" })} />
        )}
        <p className="text-[12px] text-muted-foreground">Limited-time offer templates have a fixed end time, so they can only be sent from a campaign.</p>
        {chosen ? (
          <TemplateValuesEditor
            summary={summarizeComponents(chosen.components)}
            mapping={step.mapping}
            onMapping={(mapping) => onChange({ ...step, mapping })}
            mediaUrl={step.headerMediaUrl ?? ""}
            onMediaUrl={(headerMediaUrl) => onChange({ ...step, headerMediaUrl })}
            customFields={customFields}
            connectionId={chosen.connectionId}
          />
        ) : null}
      </>
    );
  } else if (step.type === "wait") {
    body = (
      <Field label="Wait for">
        <DelayInput hours={step.hours} onChange={(hours) => onChange({ ...step, hours })} />
      </Field>
    );
  } else if (step.type === "wait_for") {
    body = (
      <>
        <Field label="Wait up to">
          <DelayInput hours={step.hours} onChange={(hours) => onChange({ ...step, hours })} />
        </Field>
        <Field label="For the customer to" hint="As soon as they do, the Yes path starts. If time runs out, the No path does.">
          <ConditionFields value={step.condition} onChange={(c) => c.kind !== "tag" && onChange({ ...step, condition: c })} />
        </Field>
      </>
    );
  } else if (step.type === "branch") {
    body = (
      <Field label="Since joining, the customer" hint="Decided right away, with no waiting.">
        <ConditionFields allowTag value={step.condition} onChange={(condition) => onChange({ ...step, condition })} />
      </Field>
    );
  } else if (step.type === "buttons") {
    body = <ButtonFields step={step} buttons={buttons} onChange={onChange} />;
  } else if (step.type === "notify") {
    body = (
      <>
        <Field label="Note for your team">
          <Textarea className={FIELD} rows={3} value={step.note} maxLength={MAX_NOTE_LENGTH} placeholder="e.g. Call them, they want to book" onChange={(e) => onChange({ ...step, note: e.target.value })} />
        </Field>
        <p className="text-[12.5px] text-muted-foreground">
          Appears in your dashboard Alerts with the customer’s name and number. It is also sent to your alert number on WhatsApp, if you saved one in{" "}
          <Link href="/dashboard/marketing/whatsapp/settings" target="_blank" className="font-semibold text-[var(--accent)] hover:underline">Settings</Link>. The customer sees nothing.
        </p>
      </>
    );
  } else if (step.type === "tag") {
    body = (
      <>
        <Select value={step.action} onValueChange={(v) => onChange({ ...step, action: v === "remove" ? "remove" : "add" })}>
          <SelectTrigger className={SELECT}><SelectValue /></SelectTrigger>
          <SelectContent><SelectItem value="add">Add a tag</SelectItem><SelectItem value="remove">Remove a tag</SelectItem></SelectContent>
        </Select>
        <Input className={FIELD} value={step.tag} maxLength={60} placeholder="e.g. interested" onChange={(e) => onChange({ ...step, tag: e.target.value })} />
        <p className="text-[12.5px] text-muted-foreground">
          {step.action === "remove"
            ? "A tag is a label on the customer, and your lists are tags too. Removing a list's name takes them off that list only: they are not deleted or unsubscribed, and they carry on in this journey."
            : "A tag is a label on the customer, such as “interested”. They don't see it. Later you can send a campaign to everyone with that tag."}
        </p>
      </>
    );
  } else {
    body = <p className="text-[13px] text-muted-foreground">The customer leaves the journey here and gets no more messages from it.</p>;
  }

  return (
    <PanelShell title={meta.label} onClose={onClose}>
      {problem ? <p className="rounded-lg bg-orange-100 px-3 py-2 text-[12.5px] text-orange-800 dark:bg-orange-950 dark:text-orange-200">{problem}</p> : null}
      {body}
      <button type="button" className="inline-flex items-center gap-1.5 border-t border-border pt-4 text-[13px] text-destructive hover:underline" onClick={onDelete}>
        <Trash2 className="size-3.5" aria-hidden /> Delete this card
      </button>
    </PanelShell>
  );
}
