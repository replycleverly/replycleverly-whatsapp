/** What the journey builder knows about each kind of card: its name, icon, colour, one line of text and what's missing. */
import { BellRing, Clock, FileText, GalleryHorizontal, GitBranch, Hourglass, MessageSquare, OctagonX, Split, Tag, type LucideIcon } from "lucide-react";

import { reactionProblems, templateAbilities, templateQuickReplies } from "@/lib/whatsapp-campaigns/journey-reactions";
import { MIN_BUTTON_PATHS, describeCondition, describeHours, describeReaction, newPersonProblem, type JourneyStep } from "@/lib/whatsapp-campaigns/journey-config";
import type { PaletteKind } from "@/lib/whatsapp-campaigns/journey-tree";
import { fillBlanks } from "@/lib/whatsapp-campaigns/template-fill";
import { summarizeComponents } from "@/lib/whatsapp-campaigns/template-schema";
import { mappingSlots } from "@/lib/whatsapp-campaigns/variables";

import type { ApprovedTemplate } from "../values-editor";

export type Tone = "start" | "message" | "wait" | "action";

export const TONE: Record<Tone, string> = {
  start: "bg-[var(--accent-soft)] text-[var(--accent)]",
  message: "bg-emerald-100 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300",
  wait: "bg-amber-100 text-amber-700 dark:bg-amber-950 dark:text-amber-300",
  action: "bg-slate-200 text-slate-700 dark:bg-slate-800 dark:text-slate-300",
};

export const PALETTE: Record<PaletteKind, { label: string; icon: LucideIcon; tone: Tone; help: string }> = {
  send: { label: "Template", icon: MessageSquare, tone: "message", help: "An approved text or picture message." },
  cards: { label: "Carousel / catalogue", icon: GalleryHorizontal, tone: "message", help: "Swipeable cards or your products." },
  form: { label: "WhatsApp Flow", icon: FileText, tone: "message", help: "A form inside the chat." },
  wait: { label: "Wait", icon: Clock, tone: "wait", help: "Pause for hours or days." },
  wait_for: { label: "Wait for a reaction", icon: Hourglass, tone: "wait", help: "Give them time to reply or tap, then split." },
  buttons: { label: "Button paths", icon: Split, tone: "wait", help: "A path for each button they tap." },
  branch: { label: "If / else", icon: GitBranch, tone: "wait", help: "Check right now and split in two." },
  tag: { label: "Add or remove tag", icon: Tag, tone: "action", help: "Label the customer." },
  notify: { label: "Tell my team", icon: BellRing, tone: "action", help: "Alert you or your staff." },
  end: { label: "End", icon: OctagonX, tone: "action", help: "Stop the journey here." },
};

export const PALETTE_GROUPS: { title: string; kinds: PaletteKind[] }[] = [
  { title: "Messages", kinds: ["send", "cards", "form"] },
  { title: "Wait and decide", kinds: ["wait", "wait_for", "buttons", "branch"] },
  { title: "Actions", kinds: ["tag", "notify", "end"] },
];

export function kindOf(s: JourneyStep): PaletteKind {
  return s.type === "send" && s.variant ? s.variant : s.type;
}

/** Templates a journey may send: the same rule the server applies (see automation-checks). */
export function journeyTemplate(t: ApprovedTemplate): boolean {
  const s = summarizeComponents(t.components);
  return !s.unsupportedReason && !s.lto;
}

export function hasCards(t: ApprovedTemplate): boolean {
  const s = summarizeComponents(t.components);
  return !!s.carousel || s.buttons.some((b) => b.type === "CATALOG" || b.type === "MPM");
}

export function hasForm(t: ApprovedTemplate): boolean {
  return summarizeComponents(t.components).buttons.some((b) => b.type === "FLOW");
}

/** The line shown inside a card. */
export function cardText(s: JourneyStep, templates: ApprovedTemplate[]): string {
  switch (s.type) {
    case "send": {
      const t = templates.find((x) => x.id === s.templateId);
      if (!t) return "Click to choose the message";
      return fillBlanks(summarizeComponents(t.components).bodyText, s.mapping) || t.name;
    }
    case "wait": return describeHours(s.hours);
    case "wait_for": return `Up to ${describeHours(s.hours)} for them to ${describeReaction(s.condition)}`;
    case "branch": return s.condition.kind === "tag" ? `Has the tag “${s.condition.tag || "…"}”?` : `Since joining: ${describeCondition(s.condition)}?`;
    case "buttons": return `Up to ${describeHours(s.hours)} for a tap: ${s.paths.map((p) => p.label.trim() || "…").join(", ")}`;
    case "notify": return s.note.trim() || "Click to write the note";
    case "tag": return `${s.action === "add" ? "Add" : "Remove"} “${s.tag || "…"}”`;
    case "end": return "No more messages";
  }
}

const https = (v: string | undefined) => /^https:\/\/\S+\.\S+/.test((v ?? "").trim());

/** What still has to be filled in on this card; null = complete. The server checks the same things again. */
export function stepProblem(s: JourneyStep, templates: ApprovedTemplate[], /** The journey starts when someone writes in. */ writesIn = false): string | null {
  switch (s.type) {
    case "send": {
      if (!s.templateId) return "Choose a template.";
      const t = templates.find((x) => x.id === s.templateId);
      if (!t) return "This template is no longer approved. Choose another.";
      if (!journeyTemplate(t)) return "This kind of template can't be used in a journey. Choose another.";
      const sum = summarizeComponents(t.components);
      for (const slot of mappingSlots(sum)) {
        const v = s.mapping[slot.key]?.value?.trim();
        if (!v) {
          if (!slot.optional) return slot.kind === "body" || slot.kind === "header" ? `Choose what goes in blank {{${slot.key === "header" ? 1 : slot.key}}}.` : `“${slot.label}” is still empty.`;
        } else if ((slot.kind === "link" || slot.kind === "cardmedia") && !https(v)) return `“${slot.label}” needs a full address starting with https://`;
      }
      if (["IMAGE", "VIDEO", "DOCUMENT"].includes(sum.headerFormat) && !https(s.headerMediaUrl)) return "Paste the https:// link of the header file.";
      return writesIn ? newPersonProblem(s.mapping) : null;
    }
    case "wait": return s.hours >= 1 ? null : "Set how long to wait.";
    case "wait_for": return s.hours >= 1 ? null : "Set how long to wait.";
    case "branch": return s.condition.kind === "tag" && !s.condition.tag.trim() ? "Choose the tag to check." : null;
    case "buttons": {
      if (!(s.hours >= 1)) return "Set how long to wait.";
      const labels = s.paths.map((p) => p.label.trim().toLowerCase());
      if (labels.length < MIN_BUTTON_PATHS || labels.some((l) => !l)) return "Type the button’s text for every path.";
      return new Set(labels).size === labels.length ? null : "Two paths have the same button.";
    }
    case "tag": return s.tag.trim() ? null : "Type the tag name.";
    case "notify": return s.note.trim() ? null : "Write a short note for your team.";
    case "end": return null;
  }
}

export function quickRepliesOf(templates: ApprovedTemplate[]): (templateId: string) => string[] {
  return (id) => {
    const t = templates.find((x) => x.id === id);
    return t ? templateQuickReplies(t.components) : [];
  };
}

/** Steps that wait for something no earlier message offers. */
export function waitingProblems(steps: JourneyStep[], templates: ApprovedTemplate[]): Map<string, string> {
  return reactionProblems(steps, (id) => {
    const t = templates.find((x) => x.id === id);
    return t ? templateAbilities(t.components) : null;
  }, quickRepliesOf(templates));
}
