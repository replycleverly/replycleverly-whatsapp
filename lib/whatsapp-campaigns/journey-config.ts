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
 *  - tag        adds or removes a tag on the customer.
 *  - end        stops the journey for this customer.
 *
 * wait_for, branch and end finish their list: whatever follows lives inside "yes" or "no". Branches never
 * join back together, which is what keeps the builder a simple vertical screen.
 *
 * Every step has a stable `id`. The engine remembers where a customer is by that id, so editing a running
 * journey never moves someone onto a different step by accident.
 */
import type { VariableMapping } from "./variables";

/** What a customer can DO with a message (matches the kinds in wa_recipient_events). */
export type ReactionCondition =
  | { kind: "reply" }
  | { kind: "button"; /** Button text to match; empty = any button. */ label: string }
  | { kind: "link" }
  | { kind: "form" }
  | { kind: "cart" };

export type Condition = ReactionCondition | { kind: "tag"; tag: string };

export type SendStep = { id: string; type: "send"; templateId: string; mapping: VariableMapping; headerMediaUrl?: string };
export type WaitStep = { id: string; type: "wait"; hours: number };
export type WaitForStep = { id: string; type: "wait_for"; condition: ReactionCondition; hours: number; yes: JourneyStep[]; no: JourneyStep[] };
export type BranchStep = { id: string; type: "branch"; condition: Condition; yes: JourneyStep[]; no: JourneyStep[] };
export type TagStep = { id: string; type: "tag"; action: "add" | "remove"; tag: string };
export type EndStep = { id: string; type: "end" };
export type JourneyStep = SendStep | WaitStep | WaitForStep | BranchStep | TagStep | EndStep;

export type JourneyConfig = {
  /** The list (tag) that enrols a customer when they are added to it. */
  tag: string;
  /** Also enrol people already in the list when the journey is switched on. */
  enrolExisting: boolean;
  steps: JourneyStep[];
};

export const MAX_JOURNEY_STEPS = 30;
export const MAX_JOURNEY_DEPTH = 4;
export const MAX_JOURNEY_SENDS = 15;
export const MAX_WAIT_HOURS = 24 * 90;
export const MAX_WAIT_FOR_HOURS = 24 * 30;
export const MAX_TAG_LENGTH = 60;
export const MAX_BUTTON_LABEL = 40;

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
    case "tag": return { id, type, action: "add", tag: "" };
    case "end": return { id, type };
  }
}

/** A step that finishes its list: nothing may follow it in the same list. */
export function endsList(s: JourneyStep): boolean {
  return s.type === "wait_for" || s.type === "branch" || s.type === "end";
}

/* ───────────────────────────── reading the tree ───────────────────────────── */

export type IndexedStep = {
  step: JourneyStep;
  /** The id of the step that follows in the same list; null = the end of that list. */
  next: string | null;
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
      const yes = step.type === "wait_for" || step.type === "branch" ? step.yes : [];
      const no = step.type === "wait_for" || step.type === "branch" ? step.no : [];
      out.set(step.id, { step, next: list[i + 1]?.id ?? null, yesFirst: yes[0]?.id ?? null, noFirst: no[0]?.id ?? null, depth });
      if (yes.length) walk(yes, depth + 1);
      if (no.length) walk(no, depth + 1);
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
      if (s.type === "wait_for" || s.type === "branch") { walk(s.yes); walk(s.no); }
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
  const hits = f.events.filter((e) => e.kind === kind);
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
  if (!c.tag.trim()) e.push("Choose the list that starts the journey.");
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
