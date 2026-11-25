import {
  CalendarDays,
  CircleDot,
  Gauge,
  Hash,
  Layers,
  ListOrdered,
  Mail,
  Phone,
  Star,
  Table2,
  TextCursorInput,
  ToggleLeft,
  ChevronsUpDown,
  type LucideIcon,
} from "lucide-react";

import type { QuestionDefinition, QuestionType } from "@/lib/questionnaires/definitions";

export type TypeMeta = {
  label: string;
  hint: string;
  icon: LucideIcon;
  /** Tailwind classes for the small coloured badge behind the icon. */
  tone: string;
};

/** What the "Add new question" grid offers, in order. */
export const TILE_TYPES: QuestionType[] = [
  "single_choice",
  "short_text",
  "rating",
  "date",
  "ranking",
  "likert",
  "nps",
  "section",
];

export const TYPE_META: Record<QuestionType, TypeMeta> = {
  single_choice: { label: "Choice", hint: "Pick one or several", icon: CircleDot, tone: "bg-blue-100 text-blue-700 dark:bg-blue-950 dark:text-blue-300" },
  multiple_choice: { label: "Choice", hint: "Pick one or several", icon: CircleDot, tone: "bg-blue-100 text-blue-700 dark:bg-blue-950 dark:text-blue-300" },
  short_text: { label: "Text", hint: "Short or long answer", icon: TextCursorInput, tone: "bg-slate-200 text-slate-700 dark:bg-slate-800 dark:text-slate-200" },
  long_text: { label: "Text", hint: "Short or long answer", icon: TextCursorInput, tone: "bg-slate-200 text-slate-700 dark:bg-slate-800 dark:text-slate-200" },
  rating: { label: "Rating", hint: "Stars or numbers", icon: Star, tone: "bg-amber-100 text-amber-700 dark:bg-amber-950 dark:text-amber-300" },
  date: { label: "Date", hint: "Pick a date", icon: CalendarDays, tone: "bg-teal-100 text-teal-700 dark:bg-teal-950 dark:text-teal-300" },
  ranking: { label: "Ranking", hint: "Put things in order", icon: ListOrdered, tone: "bg-violet-100 text-violet-700 dark:bg-violet-950 dark:text-violet-300" },
  likert: { label: "Likert", hint: "Grid of statements", icon: Table2, tone: "bg-pink-100 text-pink-700 dark:bg-pink-950 dark:text-pink-300" },
  nps: { label: "Net Promoter Score", hint: "0 to 10 recommend score", icon: Gauge, tone: "bg-green-100 text-green-700 dark:bg-green-950 dark:text-green-300" },
  section: { label: "Section", hint: "Start a new page", icon: Layers, tone: "bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300" },
  // Older questionnaires may still hold these; they are edited but not offered for new questions.
  dropdown: { label: "Dropdown", hint: "Pick from a list", icon: ChevronsUpDown, tone: "bg-blue-100 text-blue-700 dark:bg-blue-950 dark:text-blue-300" },
  yes_no: { label: "Yes / No", hint: "Two answers", icon: ToggleLeft, tone: "bg-blue-100 text-blue-700 dark:bg-blue-950 dark:text-blue-300" },
  email: { label: "Email", hint: "An email address", icon: Mail, tone: "bg-slate-200 text-slate-700 dark:bg-slate-800 dark:text-slate-200" },
  phone: { label: "Phone number", hint: "A phone number", icon: Phone, tone: "bg-slate-200 text-slate-700 dark:bg-slate-800 dark:text-slate-200" },
  number: { label: "Number", hint: "A number", icon: Hash, tone: "bg-slate-200 text-slate-700 dark:bg-slate-800 dark:text-slate-200" },
};

export function typeLabel(question: Pick<QuestionDefinition, "type">): string {
  return TYPE_META[question.type].label;
}

export function TypeBadge({
  type,
  className = "h-10 w-10",
}: {
  type: QuestionType;
  className?: string;
}) {
  const meta = TYPE_META[type];
  const Icon = meta.icon;
  return (
    <span
      className={`inline-flex shrink-0 items-center justify-center rounded-xl ${meta.tone} ${className}`}
      aria-hidden
    >
      <Icon className="h-5 w-5" />
    </span>
  );
}

/** Artwork for the "Add new question" tiles, as in the approved design. */
export const TILE_ART: Partial<Record<QuestionType, { colors: [string, string]; paths: string }>> = {
  single_choice: { colors: ["#E5EBFD", "#1A35D8"], paths: '<circle cx="6" cy="7" r="2.3"/><circle cx="6" cy="12" r="2.3" fill="currentColor"/><circle cx="6" cy="17" r="2.3"/><path d="M12 7h8M12 12h8M12 17h8"/>' },
  short_text: { colors: ["#E2E8F0", "#334155"], paths: '<rect x="3" y="7" width="18" height="10" rx="2.5"/><path d="M7 12h6"/>' },
  rating: { colors: ["#FEF3C7", "#B45309"], paths: '<path d="M12 3.5l2.6 5.4 5.9.8-4.3 4.1 1 5.9L12 16.9 6.8 19.7l1-5.9L3.5 9.7l5.9-.8z" fill="currentColor"/>' },
  date: { colors: ["#CCFBF1", "#0F766E"], paths: '<rect x="4" y="5" width="16" height="15" rx="2.5"/><path d="M4 10h16M8.5 3v4M15.5 3v4"/><circle cx="9" cy="14" r="1" fill="currentColor"/><circle cx="13" cy="14" r="1" fill="currentColor"/><circle cx="9" cy="17.2" r="1" fill="currentColor"/>' },
  ranking: { colors: ["#EDE9FE", "#6D28D9"], paths: '<rect x="4" y="4.5" width="16" height="4" rx="1.5" fill="currentColor"/><rect x="4" y="10.5" width="11" height="4" rx="1.5" fill="currentColor" opacity=".65"/><rect x="4" y="16.5" width="6.5" height="4" rx="1.5" fill="currentColor" opacity=".35"/>' },
  likert: { colors: ["#FCE7F3", "#BE185D"], paths: '<rect x="3.5" y="4.5" width="17" height="15" rx="2.5"/><path d="M3.5 9.5h17M3.5 14.5h17M9.5 4.5v15"/><circle cx="14" cy="12" r="1.3" fill="currentColor"/><circle cx="17.5" cy="17" r="1.3" fill="currentColor"/>' },
  nps: { colors: ["#DCFCE7", "#15803D"], paths: '<path d="M3.5 17a8.5 8.5 0 0117 0"/><path d="M12 17l4.2-5.4"/><circle cx="12" cy="17" r="1.6" fill="currentColor"/><path d="M5.7 12.2l1 .7M12 8.5v1.2M18.3 12.2l-1 .7"/>' },
  section: { colors: ["#F1F5F9", "#475569"], paths: '<rect x="4" y="4" width="16" height="6.5" rx="2" fill="currentColor" opacity=".3"/><rect x="4" y="13.5" width="16" height="6.5" rx="2"/><path d="M9 10.5v3"/>' },
};
