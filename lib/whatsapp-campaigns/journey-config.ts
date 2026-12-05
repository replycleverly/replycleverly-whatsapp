/**
 * WhatsApp journeys: a drip sequence that can branch. PURE (type-only imports): used by the builder
 * screens, the server actions, the engine and the tests.
 *
 * A journey is a TREE of steps, not a free-form graph:
 *
 *   "When a customer is added to list L"
 *     send message A
 *     wait 2 days
 *     wait up to 3 days for a button tap  ->  tapped:   [ send B ]
 *                                          ->  nothing:  [ send C, add tag "cold" ]
 *
 *  - send       sends one approved template (same rules as a drip message).
 *  - wait       waits a fixed time, then goes on.
 *  - wait_for   waits up to N hours for the customer to DO something (reply, tap a button, open a
 *               link, fill in a form, send a cart). "yes" runs when they did, "no" when time ran out.
 *  - branch     decides right now (did they reply / tap / open a link / fill a form since they joined,
 *               or do they have a tag?). "yes" or "no".
 *  - buttons    waits up to N hours for a button tap and takes the path named after that button;
 *               any other outcome takes "no" ("Else").
 *  - notify     tells the business's own team (dashboard alert, and WhatsApp when alerts are set up).
 *  - tag        adds or removes a tag on the customer.
 *  - end        stops the journey for this customer.
 *
 * wait_for, branch, buttons and end finish their list: whatever follows lives inside a path. Branches never
 * join back together, which is what keeps the builder a simple vertical screen.
 *
 * Every step has a stable `id`. The engine remembers where a customer is by that id, so editing a running
 * journey never moves someone onto a different step by accident.
 */
import { classifyOptOut } from "./opt-out";
import type { VariableMapping } from "./variables";

/** What a customer can DO with a message (matches the kinds in wa_recipient_events). */
export type ReactionCondition =
  | { kind: "reply" }
  | { kind: "button"; /** Button text to match; empty = any button. */ label: string }
  | { kind: "link" }
  | { kind: "form" }
  | { kind: "cart" };

export type Condition = ReactionCondition | { kind: "tag"; tag: string };

/** `variant` only narrows the template choice: forms (a form button) or cards (carousel / catalogue). */
export type SendStep = { id: string; type: "send"; templateId: string; mapping: VariableMapping; headerMediaUrl?: string; variant?: "form" | "cards" };
export type WaitStep = { id: string; type: "wait"; hours: number };
export type WaitForStep = { id: string; type: "wait_for"; condition: ReactionCondition; hours: number; yes: JourneyStep[]; no: JourneyStep[] };
export type BranchStep = { id: string; type: "branch"; condition: Condition; yes: JourneyStep[]; no: JourneyStep[] };
export type TagStep = { id: string; type: "tag"; action: "add" | "remove"; tag: string };
export type EndStep = { id: string; type: "end" };
export type NotifyStep = { id: string; type: "notify"; note: string };
export type ButtonPath = { id: string; /** The quick-reply button's text. */ label: string; steps: JourneyStep[] };
export type ButtonsStep = { id: string; type: "buttons"; hours: number; paths: ButtonPath[]; no: JourneyStep[] };
export type JourneyStep = SendStep | WaitStep | WaitForStep | BranchStep | ButtonsStep | TagStep | NotifyStep | EndStep;
export type SplitStep = WaitForStep | BranchStep | ButtonsStep;

/** What puts a customer into the journey: joining a list (the default), a date on the contact, or a message they send. */
export type JourneyStart =
  | { type: "list" }
  | { type: "message"; /** The message must contain one of these words or phrases. */ keywords: string[] }
  | {
      type: "date";
      /** Name of the contact column that holds the date (for example "birthday"). */
      dateField: string;
      dateFormat: "DMY" | "MDY";
      repeat: "yearly" | "once";
      /** Start this many days BEFORE the date (0 = on the day). */
      daysBefore: number;
      sendTime: string;
    };

export type JourneySettings = {
  description?: string;
  /** Local date and time in `timezone`, "2026-12-31T09:00". Empty = no limit. */
  startAt?: string;
  endAt?: string;
  timezone?: string;
  /** At the end time: stop everyone (default), or let customers already inside finish. */
  onEnd?: "stop" | "finish";
  /** Messages go out only between these local times. Both empty = any time. */
  sendFrom?: string;
  sendTo?: string;
  stopOnReply?: boolean;
  stopOnClick?: boolean;
  /** List start: a customer who is removed from the list and added again goes through it again. */
  reentry?: boolean;
  /** The WhatsApp number chosen on the screen; the templates decide which number actually sends. */
  connectionId?: string;
};

export type JourneyConfig = JourneySettings & {
  /** List start: the list that enrols a customer. Date start: optionally limits it to one list. */
  tag: string;
  /** Also enrol people already in the list when the journey is switched on. */
  enrolExisting: boolean;
  steps: JourneyStep[];
  start?: JourneyStart;
  /** Cards a person has pulled up or down: how far, by step id. What follows a card moves with it. */
  layout?: Record<string, number>;
  /** Engine bookkeeping (date start): the local date of the last run, so it fires once a day. */
  lastRun?: string;
};

export const MAX_DESCRIPTION = 300;
export const MAX_DAYS_BEFORE_START = 60;

export function startOf(c: JourneyConfig): JourneyStart {
  return c.start?.type === "date" || c.start?.type === "message" ? c.start : { type: "list" };
}

export function defaultDateStart(): Extract<JourneyStart, { type: "date" }> {
  return { type: "date", dateField: "", dateFormat: "DMY", repeat: "yearly", daysBefore: 0, sendTime: "09:00" };
}

export function describeStart(c: JourneyConfig): string {
  const s = startOf(c);
  if (s.type === "list") return c.tag.trim() ? `Added to “${c.tag.trim()}”` : "Joins a list";
  if (s.type === "message") {
    const words = cleanKeywords(s.keywords);
    return words.length ? `Sends “${words.join("” or “")}”` : "Customer sends a message";
  }
  const field = s.dateField.trim() || "a date";
  const when = s.daysBefore > 0 ? `${s.daysBefore} day${s.daysBefore === 1 ? "" : "s"} before` : "On";
  return `${when} “${field}” at ${s.sendTime}`;
}

export const MAX_JOURNEY_STEPS = 30;
export const MAX_JOURNEY_DEPTH = 4;
export const MAX_JOURNEY_SENDS = 15;
export const MAX_WAIT_HOURS = 24 * 90;
export const MAX_WAIT_FOR_HOURS = 24 * 30;
export const MAX_TAG_LENGTH = 60;
export const MAX_BUTTON_LABEL = 40;
export const MIN_BUTTON_PATHS = 1;
export const MAX_BUTTON_PATHS = 5;
export const MAX_NOTE_LENGTH = 200;
export const MAX_KEYWORDS = 10;
export const MAX_KEYWORD_LENGTH = 40;

/** Trimmed, without blanks or repeats. */
export function cleanKeywords(words: unknown): string[] {
  const out = new Map<string, string>();
  for (const w of Array.isArray(words) ? words : []) {
    const t = String(w ?? "").trim().replace(/\s+/g, " ");
    if (t) out.set(t.toLowerCase(), t);
  }
  return [...out.values()];
}

/**
 * In a journey people start by writing in, someone new may have nothing saved yet, and a message with an
 * empty blank is not sent. So a blank filled from the contact needs its "If empty, use…" word.
 */
export function newPersonProblem(mapping: VariableMapping): string | null {
  const bare = Object.entries(mapping).find(([, s]) => s.type === "field" && s.value && s.value !== "phone" && !s.fallback?.trim());
  if (!bare) return null;
  const blank = /^\d+$/.test(bare[0]) ? `blank {{${bare[0]}}}` : "each blank filled from the contact";
  return `Fill “If empty, use…” for ${blank}: someone writing for the first time may have nothing saved.`;
}

/** Does the message contain one of the words, as whole words ("price" is not found in "priceless")? */
export function matchesKeyword(message: string, keywords: string[]): boolean {
  const part = "[\\p{L}\\p{M}\\p{N}]";
  const text = message.trim().replace(/\s+/g, " ").toLowerCase();
  return cleanKeywords(keywords).some((w) => {
    const word = w.toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    return new RegExp(`(?<!${part})${word}(?!${part})`, "u").test(text);
  });
}

export function newStepId(): string {
  const chars = "abcdefghijklmnopqrstuvwxyz0123456789";
  let s = "";
  for (let i = 0; i < 8; i++) s += chars[Math.floor(Math.random() * chars.length)];
  return s;
}

export function emptyJourneyConfig(): JourneyConfig {
  return { tag: "", enrolExisting: false, steps: [{ id: newStepId(), type: "send", templateId: "", mapping: {} }] };
}

export function newStep(type: JourneyStep["type"]): JourneyStep {
  const id = newStepId();
  switch (type) {
    case "send": return { id, type, templateId: "", mapping: {} };
    case "wait": return { id, type, hours: 48 };
    case "wait_for": return { id, type, condition: { kind: "button", label: "" }, hours: 72, yes: [], no: [] };
    case "branch": return { id, type, condition: { kind: "reply" }, yes: [], no: [] };
    case "buttons": return { id, type, hours: 72, paths: buttonPaths(["", ""]), no: [] };
    case "tag": return { id, type, action: "add", tag: "" };
    case "notify": return { id, type, note: "" };
    case "end": return { id, type };
  }
}

export function buttonPaths(labels: string[]): ButtonPath[] {
  return labels.slice(0, MAX_BUTTON_PATHS).map((label) => ({ id: newStepId(), label, steps: [] }));
}

export function isSplit(s: JourneyStep): s is SplitStep {
  return s.type === "wait_for" || s.type === "branch" || s.type === "buttons";
}

/** A path out of a split. `side` names it: "yes" / "no", or a button path's id. "no" is always drawn last. */
export type StepPath = { side: string; label: string; steps: JourneyStep[] };

export function pathsOf(s: JourneyStep): StepPath[] {
  if (s.type === "wait_for" || s.type === "branch") {
    return [{ side: "yes", label: "If yes", steps: s.yes }, { side: "no", label: "Else", steps: s.no }];
  }
  if (s.type === "buttons") {
    return [...s.paths.map((p) => ({ side: p.id, label: p.label.trim() || "Button", steps: p.steps })), { side: "no", label: "Else", steps: s.no }];
  }
  return [];
}

/** The same split with every path's steps replaced by what `change` returns. */
export function mapPaths(s: JourneyStep, change: (steps: JourneyStep[], side: string) => JourneyStep[]): JourneyStep {
  if (s.type === "wait_for" || s.type === "branch") return { ...s, yes: change(s.yes, "yes"), no: change(s.no, "no") };
  if (s.type === "buttons") {
    return { ...s, paths: s.paths.map((p) => ({ ...p, steps: change(p.steps, p.id) })), no: change(s.no, "no") };
  }
  return s;
}

/** A step that finishes its list: nothing may follow it in the same list. */
export function endsList(s: JourneyStep): boolean {
  return isSplit(s) || s.type === "end";
}

/* ───────────────────────────── reading the tree ───────────────────────────── */

export type IndexedStep = {
  step: JourneyStep;
  /** The id of the step that follows in the same list; null = the end of that list. */
  next: string | null;
  /** First step of each path of a split, by side. */
  pathFirst: Record<string, string | null>;
  /** First step of the "yes" / "no" list, for wait_for and branch. */
  yesFirst: string | null;
  noFirst: string | null;
  depth: number;
};

/** Every step by id, with where it leads. */
export function indexJourney(steps: JourneyStep[]): Map<string, IndexedStep> {
  const out = new Map<string, IndexedStep>();
  const walk = (list: JourneyStep[], depth: number) => {
    list.forEach((step, i) => {
      const paths = pathsOf(step);
      const pathFirst = Object.fromEntries(paths.map((p) => [p.side, p.steps[0]?.id ?? null]));
      out.set(step.id, { step, next: list[i + 1]?.id ?? null, pathFirst, yesFirst: pathFirst.yes ?? null, noFirst: pathFirst.no ?? null, depth });
      for (const p of paths) walk(p.steps, depth + 1);
    });
  };
  walk(steps, 0);
  return out;
}

/** Steps in reading order (for counting and for the report). */
export function flattenJourney(steps: JourneyStep[]): JourneyStep[] {
  const out: JourneyStep[] = [];
  const walk = (list: JourneyStep[]) => {
    for (const s of list) {
      out.push(s);
      for (const p of pathsOf(s)) walk(p.steps);
    }
  };
  walk(steps);
  return out;
}

export function countSends(steps: JourneyStep[]): number {
  return flattenJourney(steps).filter((s) => s.type === "send").length;
}

/* ───────────────────────────── conditions ───────────────────────────── */

/** What the customer did (rows of wa_recipient_events) and what they are tagged with. */
export type JourneyFacts = { events: { kind: string; detail: string | null }[]; tags: string[] };

/** The wa_recipient_events kind that means this reaction happened. */
export function eventKindFor(c: ReactionCondition): "reply" | "button" | "link" | "form" | "order" {
  return c.kind === "cart" ? "order" : c.kind;
}

const norm = (v: string) => v.trim().toLowerCase();

export function evalCondition(c: Condition, f: JourneyFacts): boolean {
  if (c.kind === "tag") return f.tags.some((t) => norm(t) === norm(c.tag));
  const kind = eventKindFor(c);
  // Tapping a quick-reply button sends a message back, so it is a reply too.
  const hits = f.events.filter((e) => e.kind === kind || (c.kind === "reply" && e.kind === "button"));
  if (c.kind === "button" && c.label.trim()) return hits.some((e) => norm(e.detail ?? "") === norm(c.label));
  return hits.length > 0;
}

export function describeCondition(c: Condition): string {
  switch (c.kind) {
    case "reply": return "replies";
    case "button": return c.label.trim() ? `taps “${c.label.trim()}”` : "taps a button";
    case "link": return "opens a link";
    case "form": return "fills in the form";
    case "cart": return "sends a cart";
    case "tag": return `has the tag “${c.tag}”`;
  }
}

/** The same reaction as an infinitive: "wait up to 2 days for the customer to ___". */
export function describeReaction(c: ReactionCondition): string {
  switch (c.kind) {
    case "reply": return "reply";
    case "button": return c.label.trim() ? `tap “${c.label.trim()}”` : "tap a button";
    case "link": return "open a link";
    case "form": return "fill in the form";
    case "cart": return "send a cart";
  }
}

export function describeHours(hours: number): string {
  if (hours <= 0) return "right away";
  if (hours % 24 === 0) return `${hours / 24} day${hours === 24 ? "" : "s"}`;
  return `${hours} hour${hours === 1 ? "" : "s"}`;
}

/* ───────────────────────────── validation ───────────────────────────── */

/** Everything wrong with a journey, in plain words (the first one is shown to the person). */
export function validateJourneyConfig(c: JourneyConfig): string[] {
  const e: string[] = [];
  const start = startOf(c);
  if (start.type === "list") {
    if (!c.tag.trim()) e.push("Choose the list that starts the journey.");
  } else if (start.type === "message") {
    const words = cleanKeywords(start.keywords);
    if (!words.length) e.push("Type the word a customer sends to start the journey.");
    if (words.length > MAX_KEYWORDS) e.push(`Use at most ${MAX_KEYWORDS} words.`);
    if (words.some((w) => w.length > MAX_KEYWORD_LENGTH)) e.push(`A word or phrase can be at most ${MAX_KEYWORD_LENGTH} characters.`);
    const stop = words.find((w) => classifyOptOut(w));
    if (stop) e.push(`“${stop}” is how customers unsubscribe, so it can't start a journey.`);
  } else {
    if (!start.dateField.trim()) e.push("Choose which contact column holds the date (for example birthday).");
    if (!TIME_RE.test(start.sendTime)) e.push("Enter the time to start, like 09:00.");
    if (!Number.isInteger(start.daysBefore) || start.daysBefore < 0 || start.daysBefore > MAX_DAYS_BEFORE_START) {
      e.push(`Days before must be between 0 and ${MAX_DAYS_BEFORE_START}.`);
    }
  }
  e.push(...validateJourneySettings(c));
  if (c.steps.length === 0) e.push("Add at least one step.");

  const all = flattenJourney(c.steps);
  if (all.length > MAX_JOURNEY_STEPS) e.push(`A journey can have at most ${MAX_JOURNEY_STEPS} steps.`);
  if (countSends(c.steps) === 0) e.push("Add at least one message to send.");
  if (countSends(c.steps) > MAX_JOURNEY_SENDS) e.push(`A journey can send at most ${MAX_JOURNEY_SENDS} messages.`);

  const seen = new Set<string>();
  const walk = (list: JourneyStep[], depth: number, where: string) => {
    if (depth > MAX_JOURNEY_DEPTH) e.push(`Branches can go at most ${MAX_JOURNEY_DEPTH} levels deep.`);
    list.forEach((s, i) => {
      if (!s.id || seen.has(s.id)) e.push("A step is duplicated. Reload the page and try again.");
      seen.add(s.id);
      if (endsList(s) && i < list.length - 1) {
        e.push(`${where}: nothing can come after ${s.type === "end" ? "“End”" : "a branch"}. Put the next steps inside the branch.`);
      }
      switch (s.type) {
        case "send":
          if (!s.templateId) e.push(`${where}: step ${i + 1} sends a message, so choose an approved template.`);
          break;
        case "wait":
          if (!Number.isFinite(s.hours) || s.hours < 1 || s.hours > MAX_WAIT_HOURS) e.push(`${where}: a wait must be between 1 hour and ${MAX_WAIT_HOURS / 24} days.`);
          break;
        case "wait_for":
          if (!Number.isFinite(s.hours) || s.hours < 1 || s.hours > MAX_WAIT_FOR_HOURS) e.push(`${where}: waiting for a reaction must be between 1 hour and ${MAX_WAIT_FOR_HOURS / 24} days.`);
          if (s.condition.kind === "button" && s.condition.label.length > MAX_BUTTON_LABEL) e.push(`${where}: the button text is too long.`);
          walk(s.yes, depth + 1, "If they react");
          walk(s.no, depth + 1, "If they don't");
          break;
        case "branch":
          if (s.condition.kind === "tag" && !s.condition.tag.trim()) e.push(`${where}: choose the tag to check.`);
          if (s.condition.kind === "button" && s.condition.label.length > MAX_BUTTON_LABEL) e.push(`${where}: the button text is too long.`);
          walk(s.yes, depth + 1, "If yes");
          walk(s.no, depth + 1, "If no");
          break;
        case "buttons": {
          if (!Number.isFinite(s.hours) || s.hours < 1 || s.hours > MAX_WAIT_FOR_HOURS) e.push(`${where}: waiting for a tap must be between 1 hour and ${MAX_WAIT_FOR_HOURS / 24} days.`);
          const labels = s.paths.map((p) => norm(p.label));
          if (s.paths.length < MIN_BUTTON_PATHS || s.paths.length > MAX_BUTTON_PATHS) e.push(`${where}: a button split needs ${MIN_BUTTON_PATHS} to ${MAX_BUTTON_PATHS} buttons.`);
          if (labels.some((l) => !l)) e.push(`${where}: type the button's text for every path.`);
          else if (new Set(labels).size !== labels.length) e.push(`${where}: two paths have the same button.`);
          if (s.paths.some((p) => p.label.length > MAX_BUTTON_LABEL)) e.push(`${where}: the button text is too long.`);
          const sides = new Set<string>();
          for (const p of s.paths) {
            if (!p.id || p.id === "yes" || p.id === "no" || sides.has(p.id)) e.push("A step is duplicated. Reload the page and try again.");
            sides.add(p.id);
          }
          for (const p of pathsOf(s)) walk(p.steps, depth + 1, p.side === "no" ? "Else" : `If they tap “${p.label}”`);
          break;
        }
        case "notify":
          if (!s.note.trim()) e.push(`${where}: step ${i + 1} needs a short note for your team.`);
          else if (s.note.length > MAX_NOTE_LENGTH) e.push(`${where}: the note to your team is too long.`);
          break;
        case "tag":
          if (!s.tag.trim()) e.push(`${where}: step ${i + 1} needs a tag name.`);
          else if (s.tag.trim().length > MAX_TAG_LENGTH) e.push(`${where}: the tag name is too long.`);
          break;
        case "end":
          break;
      }
    });
  };
  walk(c.steps, 0, "The journey");
  return [...new Set(e)];
}

const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;
const DATETIME_RE = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])T([01]\d|2[0-3]):[0-5]\d$/;

function knownTimeZone(tz: string): boolean {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

/** The journey's own settings: dates, sending hours and "stop if" rules. */
export function validateJourneySettings(c: JourneyConfig): string[] {
  const e: string[] = [];
  if ((c.description ?? "").length > MAX_DESCRIPTION) e.push(`The description can be at most ${MAX_DESCRIPTION} characters.`);
  if (c.timezone && !knownTimeZone(c.timezone)) e.push("Choose a valid time zone.");
  if (c.startAt && !DATETIME_RE.test(c.startAt)) e.push("Enter a full start date and time.");
  if (c.endAt && !DATETIME_RE.test(c.endAt)) e.push("Enter a full end date and time.");
  if (c.startAt && c.endAt && c.endAt <= c.startAt) e.push("The end date must be after the start date.");
  if (c.sendFrom || c.sendTo) {
    if (!TIME_RE.test(c.sendFrom ?? "") || !TIME_RE.test(c.sendTo ?? "")) e.push("Enter both sending hours, like 09:00 and 21:00.");
    else if ((c.sendTo as string) <= (c.sendFrom as string)) e.push("Sending hours must end later than they start.");
  }
  const start = startOf(c);
  if (start.type === "date" && c.sendFrom && c.sendTo && (start.sendTime < c.sendFrom || start.sendTime >= c.sendTo)) {
    e.push("The start time is outside your sending hours. Change one of them.");
  }
  const reactions = flattenJourney(c.steps).flatMap((s) => (s.type === "wait_for" || s.type === "branch" ? [s.condition.kind] : s.type === "buttons" ? ["button" as const] : []));
  if (c.stopOnReply && reactions.some((k) => k === "reply" || k === "button" || k === "form" || k === "cart")) {
    e.push("“Stop if the customer replies” would end the journey before your step that checks for their reply, tap, form or cart. Turn one of them off.");
  }
  if (c.stopOnClick && reactions.includes("link")) {
    e.push("“Stop if the customer opens a link” would end the journey before your step that checks for a link. Turn one of them off.");
  }
  return e;
}
