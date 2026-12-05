/**
 * A step that waits for a tap, a link click, a filled-in Flow or a cart can only ever see one if an earlier
 * message on its path offers it. Without that, every customer silently goes to "Else". PURE: the builder
 * shows these as warnings and the server refuses to switch such a journey on.
 */
import { pathsOf, type JourneyStep, type ReactionCondition } from "./journey-config";
import { summarizeComponents } from "./template-schema";

type Ability = Exclude<ReactionCondition["kind"], "reply">;

const NEEDS: Record<Ability, string> = {
  button: "This waits for a button tap, but no message before it has a reply button. Choose a template with a quick-reply button.",
  link: "This waits for a link to be opened, but no message before it has a tracked link button. Choose a template with one.",
  form: "This waits for a Flow to be filled in, but no message before it is a WhatsApp Flow template.",
  cart: "This waits for a cart, but no message before it is a catalogue or multi-product template.",
};

/**
 * The quick-reply texts of the nearest message above this spot that has any: what a button split there
 * would be listening for.
 */
export function buttonsBefore(
  steps: JourneyStep[],
  at: { owner: string | null; side: string | null; index: number },
  repliesOf: (templateId: string) => string[],
): string[] {
  const walk = (list: JourneyStep[], owner: string | null, side: string | null, found: string[]): string[] | null => {
    let last = found;
    for (let i = 0; i <= list.length; i++) {
      if (owner === at.owner && side === at.side && i === at.index) return last;
      const s = list[i];
      if (!s) break;
      if (s.type === "send") {
        const texts = repliesOf(s.templateId);
        if (texts.length) last = texts;
      }
      for (const p of pathsOf(s)) {
        const inside = walk(p.steps, s.id, p.side, last);
        if (inside) return inside;
      }
    }
    return null;
  };
  return walk(steps, null, null, []) ?? [];
}

const missing = (label: string) => `No message before this has a reply button saying “${label.trim()}”. Use the exact text of your template's button.`;

export function templateAbilities(components: unknown): Ability[] {
  const s = summarizeComponents(components);
  const buttons = [...s.buttons, ...(s.carousel?.cards.flatMap((c) => c.buttons) ?? [])];
  const out: Ability[] = [];
  if (buttons.some((b) => b.type === "QUICK_REPLY")) out.push("button");
  if (buttons.some((b) => b.tracked)) out.push("link");
  if (buttons.some((b) => b.type === "FLOW")) out.push("form");
  if (buttons.some((b) => b.type === "CATALOG" || b.type === "MPM")) out.push("cart");
  return out;
}

/** The texts of a template's quick-reply buttons, carousel cards included. */
export function templateQuickReplies(components: unknown): string[] {
  const s = summarizeComponents(components);
  const buttons = [...s.buttons, ...(s.carousel?.cards.flatMap((c) => c.buttons) ?? [])];
  return [...new Set(buttons.filter((b) => b.type === "QUICK_REPLY").map((b) => b.text.trim()).filter(Boolean))];
}

const same = (v: string) => v.trim().toLowerCase();

/**
 * Problem text by step id. `abilitiesOf` returns null for a template it does not know (not chosen yet),
 * and nothing after such a message is judged: that card already carries its own warning.
 */
export function reactionProblems(
  steps: JourneyStep[],
  abilitiesOf: (templateId: string) => Ability[] | null,
  repliesOf: (templateId: string) => string[],
): Map<string, string> {
  const out = new Map<string, string>();
  const walk = (list: JourneyStep[], before: Set<Ability>, textsBefore: Set<string>, unknown: boolean) => {
    const have = new Set(before);
    const texts = new Set(textsBefore);
    let unsure = unknown;
    for (const s of list) {
      if (s.type === "send") {
        const abilities = abilitiesOf(s.templateId);
        if (!abilities) unsure = true;
        else {
          for (const a of abilities) have.add(a);
          for (const t of repliesOf(s.templateId)) texts.add(same(t));
        }
        continue;
      }
      if (s.type === "wait_for" || s.type === "branch") {
        const c = s.condition;
        if (c.kind !== "tag" && c.kind !== "reply" && !have.has(c.kind) && !unsure) out.set(s.id, NEEDS[c.kind]);
        else if (c.kind === "button" && c.label.trim() && !texts.has(same(c.label)) && !unsure) out.set(s.id, missing(c.label));
      } else if (s.type === "buttons" && !unsure) {
        const absent = s.paths.find((p) => p.label.trim() && !texts.has(same(p.label)));
        if (!have.has("button")) out.set(s.id, NEEDS.button);
        else if (absent) out.set(s.id, missing(absent.label));
      }
      for (const p of pathsOf(s)) walk(p.steps, have, texts, unsure);
    }
  };
  walk(steps, new Set(), new Set(), false);
  return out;
}
