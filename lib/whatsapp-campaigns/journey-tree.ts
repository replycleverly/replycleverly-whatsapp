/**
 * Editing a journey on the canvas: put a step on a line, move it, remove it, and the ready-made starting
 * points. PURE: every function returns a new tree and never changes the one it was given.
 */
import {
  defaultDateStart,
  endsList,
  flattenJourney,
  isSplit,
  mapPaths,
  pathsOf,
  newStep,
  newStepId,
  MAX_JOURNEY_DEPTH,
  MAX_JOURNEY_STEPS,
  type JourneyConfig,
  type JourneyStep,
} from "./journey-config";

/** The options in the left-hand list. */
export type PaletteKind = "send" | "cards" | "form" | "wait" | "wait_for" | "branch" | "buttons" | "notify" | "tag" | "end";

/** A "+" on a line: position `index` in the top path (owner null) or in one path of a split (see pathsOf). */
export type Slot = { owner: string | null; side: string | null; index: number };

export type TreeResult = { ok: true; steps: JourneyStep[] } | { ok: false; error: string };

export function itemStep(kind: PaletteKind): JourneyStep {
  if (kind === "form" || kind === "cards") return { id: newStepId(), type: "send", templateId: "", mapping: {}, variant: kind };
  return newStep(kind);
}

function listAt(steps: JourneyStep[], slot: Slot): JourneyStep[] | null {
  if (!slot.owner) return steps;
  const owner = flattenJourney(steps).find((s) => s.id === slot.owner);
  return (owner && pathsOf(owner).find((p) => p.side === slot.side)?.steps) || null;
}

function replaceList(steps: JourneyStep[], slot: Slot, list: JourneyStep[]): JourneyStep[] {
  if (!slot.owner) return list;
  return steps.map((s) => {
    if (!isSplit(s)) return s;
    if (s.id === slot.owner) return mapPaths(s, (steps, side) => (side === slot.side ? list : steps));
    return mapPaths(s, (steps) => replaceList(steps, slot, list));
  });
}

function depthOf(steps: JourneyStep[]): number {
  return steps.reduce((d, s) => (isSplit(s) ? Math.max(d, ...pathsOf(s).map((p) => 1 + depthOf(p.steps))) : d), 0);
}

function slotDepth(steps: JourneyStep[], owner: string | null): number {
  const walk = (list: JourneyStep[], depth: number): number => {
    for (const s of list) {
      if (!isSplit(s)) continue;
      if (s.id === owner) return depth + 1;
      const found = Math.max(...pathsOf(s).map((p) => walk(p.steps, depth + 1)));
      if (found) return found;
    }
    return 0;
  };
  return owner ? walk(steps, 0) : 0;
}

/** Put a step on a line. A split takes whatever followed it into its first path, so nothing is lost. */
export function insertStep(steps: JourneyStep[], slot: Slot, step: JourneyStep): TreeResult {
  const list = listAt(steps, slot);
  if (!list || slot.index < 0 || slot.index > list.length) return { ok: false, error: "That spot no longer exists." };
  if (slot.index > 0 && endsList(list[slot.index - 1])) return { ok: false, error: "That path has already ended." };
  const after = list.slice(slot.index);
  let placed = step;
  if (step.type === "end" && after.length) return { ok: false, error: "“End” can only go at the end of a path." };
  if (isSplit(step) && after.length) {
    const first = pathsOf(step)[0];
    if (first.steps.length) return { ok: false, error: "A step that splits into paths can only be moved to the end of a path." };
    placed = mapPaths(step, (steps, side) => (side === first.side ? after : steps));
  }
  const nextList = isSplit(step) ? [...list.slice(0, slot.index), placed] : [...list.slice(0, slot.index), placed, ...after];
  const next = replaceList(steps, slot, nextList);
  if (flattenJourney(next).length > MAX_JOURNEY_STEPS) return { ok: false, error: `A journey can have at most ${MAX_JOURNEY_STEPS} steps.` };
  if (slotDepth(steps, slot.owner) + depthOf([placed]) > MAX_JOURNEY_DEPTH) return { ok: false, error: `Paths can split at most ${MAX_JOURNEY_DEPTH} levels deep.` };
  return { ok: true, steps: next };
}

/** Remove a step; a split takes its paths with it. */
export function removeStep(steps: JourneyStep[], id: string): JourneyStep[] {
  return steps
    .filter((s) => s.id !== id)
    .map((s) => mapPaths(s, (list) => removeStep(list, id)));
}

export function updateStep(steps: JourneyStep[], step: JourneyStep): JourneyStep[] {
  return steps.map((s) => {
    if (s.id === step.id) return step;
    return mapPaths(s, (list) => updateStep(list, step));
  });
}

export function whereIs(steps: JourneyStep[], id: string, owner: string | null = null, side: string | null = null): Slot | null {
  const index = steps.findIndex((s) => s.id === id);
  if (index >= 0) return { owner, side, index };
  for (const s of steps) {
    for (const p of pathsOf(s)) {
      const found = whereIs(p.steps, id, s.id, p.side);
      if (found) return found;
    }
  }
  return null;
}

/** Drag a card to another line. A split moves with everything inside it. */
export function moveStep(steps: JourneyStep[], id: string, to: Slot): TreeResult {
  const step = flattenJourney(steps).find((s) => s.id === id);
  const from = whereIs(steps, id);
  if (!step || !from) return { ok: false, error: "That step no longer exists." };
  if (to.owner && flattenJourney([step]).some((s) => s.id === to.owner)) return { ok: false, error: "A step can't be moved inside its own path." };
  const sameList = from.owner === to.owner && from.side === to.side;
  if (sameList && (to.index === from.index || to.index === from.index + 1)) return { ok: true, steps };
  const index = sameList && from.index < to.index ? to.index - 1 : to.index;
  return insertStep(removeStep(steps, id), { ...to, index }, step);
}

/* ───────────────────────────── ready-made journeys ("Journey templates") ───────────────────────────── */

export type PresetKey =
  | "blank" | "birthday" | "anniversary" | "appointment" | "service" | "renewal" | "payment" | "expiry"
  | "welcome" | "nurture" | "event" | "thankyou" | "feedback" | "winback"
  | "followup" | "welcomeoffer" | "birthdayoffer" | "flashsale" | "stillthinking" | "vip" | "products";

export const PRESET_GROUPS = ["Birthdays and reminders", "Offers and discounts", "New customers and sales", "After the sale and win back"] as const;

export const PRESETS: { key: Exclude<PresetKey, "blank">; group: (typeof PRESET_GROUPS)[number]; title: string }[] = [
  {
    key: "birthday",
    group: "Birthdays and reminders",
    title: "Birthday wishes",
  },
  {
    key: "anniversary",
    group: "Birthdays and reminders",
    title: "Anniversary wishes",
  },
  {
    key: "appointment",
    group: "Birthdays and reminders",
    title: "Appointment reminder",
  },
  {
    key: "service",
    group: "Birthdays and reminders",
    title: "Service or check-up due",
  },
  {
    key: "renewal",
    group: "Birthdays and reminders",
    title: "Renewal reminder",
  },
  {
    key: "payment",
    group: "Birthdays and reminders",
    title: "Payment due reminder",
  },
  {
    key: "expiry",
    group: "Birthdays and reminders",
    title: "Expiry reminder",
  },
  {
    key: "followup",
    group: "Offers and discounts",
    title: "Discount offer with reminder",
  },
  {
    key: "welcomeoffer",
    group: "Offers and discounts",
    title: "Welcome discount",
  },
  {
    key: "birthdayoffer",
    group: "Offers and discounts",
    title: "Birthday discount",
  },
  {
    key: "flashsale",
    group: "Offers and discounts",
    title: "Flash sale with last call",
  },
  {
    key: "stillthinking",
    group: "Offers and discounts",
    title: "Looked but did not buy",
  },
  {
    key: "vip",
    group: "Offers and discounts",
    title: "VIP early access",
  },
  {
    key: "products",
    group: "Offers and discounts",
    title: "Catalogue offer",
  },
  {
    key: "welcome",
    group: "New customers and sales",
    title: "Welcome series",
  },
  {
    key: "nurture",
    group: "New customers and sales",
    title: "Lead nurture",
  },
  {
    key: "event",
    group: "New customers and sales",
    title: "Event invitation",
  },
  {
    key: "thankyou",
    group: "After the sale and win back",
    title: "Thank you after a purchase",
  },
  {
    key: "feedback",
    group: "After the sale and win back",
    title: "Feedback after a visit",
  },
  {
    key: "winback",
    group: "After the sale and win back",
    title: "Win back",
  },
];

const send = (variant?: "form" | "cards"): JourneyStep => ({ id: newStepId(), type: "send", templateId: "", mapping: {}, ...(variant ? { variant } : {}) });
const wait = (hours: number): JourneyStep => ({ id: newStepId(), type: "wait", hours });
const tag = (name: string): JourneyStep => ({ id: newStepId(), type: "tag", action: "add", tag: name });
const waitFor = (kind: "button" | "reply" | "link" | "form" | "cart", hours: number, yes: JourneyStep[], no: JourneyStep[]): JourneyStep => ({
  id: newStepId(), type: "wait_for", condition: kind === "button" ? { kind, label: "" } : { kind }, hours, yes, no,
});

export function presetJourney(key: PresetKey): { name: string; config: JourneyConfig } {
  const base: JourneyConfig = { tag: "", enrolExisting: false, steps: [send()], start: { type: "list" }, onEnd: "stop", timezone: "UTC" };
  const onDate = (dateField: string, daysBefore: number, repeat: "yearly" | "once", steps: JourneyStep[]): JourneyConfig => ({
    ...base, steps, start: { ...defaultDateStart(), dateField, daysBefore, repeat },
  });
  const list = (...steps: JourneyStep[]): JourneyConfig => ({ ...base, steps });
  switch (key) {
    case "anniversary": return { name: "Anniversary wishes", config: onDate("anniversary", 0, "yearly", [send()]) };
    case "service": return { name: "Service due reminder", config: onDate("service_date", 7, "once", [send(), waitFor("button", 72, [tag("wants-booking")], [])]) };
    case "payment": return { name: "Payment due reminder", config: onDate("due_date", 3, "once", [send(), wait(48), send()]) };
    case "expiry": return { name: "Expiry reminder", config: onDate("expiry_date", 30, "once", [send(), wait(552), send()]) };
    case "thankyou": return { name: "Thank you and review", config: list(send(), wait(168), send()) };
    case "welcomeoffer": return { name: "Welcome discount", config: list(send(), wait(120), send()) };
    case "birthdayoffer": return { name: "Birthday discount", config: onDate("birthday", 3, "yearly", [send(), wait(72), send()]) };
    case "flashsale": return { name: "Flash sale", config: list(send(), waitFor("link", 20, [tag("opened-sale")], [send()])) };
    case "stillthinking": return { name: "Looked but did not buy", config: list(send(), waitFor("link", 48, [wait(24), send()], [])) };
    case "vip": return { name: "VIP early access", config: list(send(), waitFor("reply", 48, [tag("vip-interested")], [])) };
    case "welcome": return { name: "Welcome series", config: list(send(), wait(48), send()) };
    case "birthday": return { name: "Birthday wishes", config: onDate("birthday", 0, "yearly", [send()]) };
    case "appointment": return { name: "Appointment reminder", config: onDate("appointment_date", 1, "once", [send()]) };
    case "renewal": return { name: "Renewal reminder", config: onDate("renewal_date", 30, "yearly", [send(), waitFor("reply", 168, [tag("renewal-interested")], [send()])]) };
    case "followup": return { name: "Discount offer", config: list(send(), waitFor("button", 72, [tag("interested")], [send()])) };
    case "event": return { name: "Event invitation", config: list(send(), waitFor("button", 48, [tag("attending")], [send()])) };
    case "products": return { name: "Catalogue offer", config: list(send("cards"), waitFor("cart", 48, [tag("ordered")], [send()])) };
    case "feedback": return { name: "Feedback after a visit", config: list(wait(24), send("form"), waitFor("form", 72, [tag("gave-feedback")], [send()])) };
    case "nurture": return { name: "Lead nurture", config: list(send(), wait(72), send(), wait(96), send()) };
    case "winback": return { name: "Win back", config: list(send(), waitFor("reply", 120, [tag("re-engaged")], [send(), waitFor("reply", 168, [tag("re-engaged")], [tag("inactive")])])) };
    // A new journey is a blank sheet: only the Start card.
    default: return { name: "", config: { ...base, steps: [] } };
  }
}
