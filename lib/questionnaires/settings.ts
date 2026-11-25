/**
 * Settings that sit beside a questionnaire's questions: the headline score,
 * the look of the public form, the contact details it asks for, and a close
 * date.
 *
 * They live as ONE reserved entry inside the existing `questions` jsonb array
 * (type "settings"), so this feature needs no new database column. Every
 * reader goes through `splitStored`, so the entry never reaches the code that
 * renders or validates questions; every writer goes through `joinStored`.
 * Isomorphic: no "server-only", no DB imports.
 */

import {
  DEFAULT_COLLECT_FIELDS,
  defaultSettings,
  FORM_LAYOUTS,
  HEADLINE_METRICS,
  QUESTIONNAIRE_LIMITS as L,
  type CollectField,
  type FormLayout,
  type FormLook,
  type HeadlineMetric,
  type QuestionDefinition,
  type QuestionnaireSettings,
} from "./definitions";

export const SETTINGS_ENTRY_ID = "__settings";

export type SettingsEntry = {
  id: typeof SETTINGS_ENTRY_ID;
  type: "settings";
  settings: QuestionnaireSettings;
};

/** What the `questions` column actually holds. */
export type StoredQuestion = QuestionDefinition | SettingsEntry;

const COLOR_PATTERN = /^#[0-9a-fA-F]{6}$/;
const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const FIELD_ID_PATTERN = /^[a-z0-9_-]{1,32}$/;
const LOGO_PATTERN =
  /^data:image\/(png|jpeg|jpg|webp|svg\+xml|gif);base64,[A-Za-z0-9+/=]+$/;

function isSettingsEntry(value: unknown): value is SettingsEntry {
  return (
    !!value &&
    typeof value === "object" &&
    (value as { type?: unknown }).type === "settings"
  );
}

/**
 * Pull the settings entry out of a stored list. Tolerant: anything missing or
 * malformed falls back to the default, so an old questionnaire (no entry at
 * all) opens with sensible settings rather than failing.
 */
export function splitStored(raw: unknown): {
  questions: QuestionDefinition[];
  settings: QuestionnaireSettings;
} {
  const list = Array.isArray(raw) ? raw : [];
  const questions: QuestionDefinition[] = [];
  let settings = defaultSettings();

  for (const item of list) {
    if (isSettingsEntry(item)) {
      const parsed = normalizeSettings(item.settings);
      if ("settings" in parsed) settings = parsed.settings;
      continue;
    }
    if (item && typeof item === "object") {
      questions.push(item as QuestionDefinition);
    }
  }

  return { questions, settings };
}

/** The inverse of `splitStored`: what to write to the column. */
export function joinStored(
  questions: QuestionDefinition[],
  settings: QuestionnaireSettings,
): StoredQuestion[] {
  return [
    ...questions,
    { id: SETTINGS_ENTRY_ID, type: "settings", settings },
  ];
}

/** Validate and tidy settings. Returns the first problem it finds. */
export function normalizeSettings(
  raw: unknown,
): { settings: QuestionnaireSettings } | { error: string } {
  const base = defaultSettings();
  if (raw === undefined || raw === null) return { settings: base };
  if (typeof raw !== "object" || Array.isArray(raw)) {
    return { error: "The settings could not be read. Reload and try again." };
  }
  const input = raw as Record<string, unknown>;

  const metric = (input.metric ?? base.metric) as HeadlineMetric;
  if (!HEADLINE_METRICS.includes(metric)) {
    return { error: "Choose NPS, CSAT, CES or no headline score." };
  }

  const look = normalizeLook(input.look);
  if ("error" in look) return look;

  const collect = normalizeCollect(input.collect);
  if ("error" in collect) return collect;

  let closeOn: string | null = null;
  if (input.closeOn !== undefined && input.closeOn !== null && input.closeOn !== "") {
    if (
      typeof input.closeOn !== "string" ||
      !DATE_PATTERN.test(input.closeOn) ||
      Number.isNaN(Date.parse(input.closeOn))
    ) {
      return { error: "Enter the close date as a valid date." };
    }
    closeOn = input.closeOn;
  }

  const template =
    typeof input.template === "string" && /^[a-z0-9_-]{1,32}$/.test(input.template)
      ? input.template
      : null;

  return {
    settings: {
      metric,
      look: look.look,
      collect: collect.collect,
      closeOn,
      showProgress: input.showProgress !== false,
      shuffle: input.shuffle === true,
      template,
    },
  };
}

function normalizeLook(raw: unknown): { look: FormLook } | { error: string } {
  const base = defaultSettings().look;
  if (raw === undefined || raw === null) return { look: base };
  if (typeof raw !== "object" || Array.isArray(raw)) {
    return { error: "The form look could not be read." };
  }
  const input = raw as Record<string, unknown>;

  let company: string | null = null;
  if (typeof input.company === "string") {
    const trimmed = input.company.trim();
    if (trimmed.length > L.companyMax) {
      return {
        error: `The company name must be ${L.companyMax} characters or fewer.`,
      };
    }
    company = trimmed || null;
  }

  let logo: string | null = null;
  if (typeof input.logo === "string" && input.logo) {
    if (input.logo.length > L.logoMax) {
      return { error: "That logo is too large. Use an image under 180 KB." };
    }
    if (!LOGO_PATTERN.test(input.logo)) {
      return { error: "The logo must be a PNG, JPG, SVG, WebP or GIF image." };
    }
    logo = input.logo;
  }

  const color = (value: unknown, fallback: string, label: string) => {
    if (value === undefined || value === null || value === "") return fallback;
    if (typeof value !== "string" || !COLOR_PATTERN.test(value)) {
      return { error: `${label} must be a colour like #1A35D8.` };
    }
    return value.toUpperCase();
  };
  const accent = color(input.accent, base.accent, "The brand colour");
  if (typeof accent === "object") return accent;
  const formColor = color(input.formColor, base.formColor, "The form colour");
  if (typeof formColor === "object") return formColor;
  const backgroundColor = color(
    input.backgroundColor,
    base.backgroundColor,
    "The background colour",
  );
  if (typeof backgroundColor === "object") return backgroundColor;

  const layout = (input.layout ?? base.layout) as FormLayout;
  if (!FORM_LAYOUTS.includes(layout)) {
    return { error: "Choose a header style." };
  }

  return {
    look: { company, logo, accent, formColor, backgroundColor, layout },
  };
}

function normalizeCollect(
  raw: unknown,
): { collect: CollectField[] } | { error: string } {
  if (raw === undefined || raw === null) {
    return { collect: DEFAULT_COLLECT_FIELDS.map((field) => ({ ...field })) };
  }
  if (!Array.isArray(raw)) {
    return { error: "The contact details could not be read." };
  }
  if (raw.length > L.collectFieldsMax) {
    return {
      error: `You can ask for at most ${L.collectFieldsMax} contact details.`,
    };
  }

  const seen = new Set<string>();
  const collect: CollectField[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object") {
      return { error: "The contact details could not be read." };
    }
    const field = item as Record<string, unknown>;
    const id = typeof field.id === "string" ? field.id : "";
    if (!FIELD_ID_PATTERN.test(id) || seen.has(id)) {
      return { error: "The contact details could not be read." };
    }
    seen.add(id);
    const label = typeof field.label === "string" ? field.label.trim() : "";
    if (!label) return { error: "Give each contact detail a name." };
    if (label.length > L.collectLabelMax) {
      return {
        error: `A contact detail name must be ${L.collectLabelMax} characters or fewer.`,
      };
    }
    const enabled = field.enabled === true;
    collect.push({
      id,
      label,
      enabled,
      required: enabled && field.required === true,
      ...(field.custom === true ? { custom: true } : {}),
    });
  }
  return { collect };
}

/**
 * The enabled contact details as real questions, so they are validated,
 * snapshotted, exported and shown in the Customers tab exactly like any other
 * answer. The id is `c_<field id>`.
 */
export function collectQuestions(
  settings: QuestionnaireSettings,
): QuestionDefinition[] {
  return settings.collect
    .filter((field) => field.enabled)
    .map((field) => ({
      id: `c_${field.id}`,
      type:
        field.id === "email"
          ? ("email" as const)
          : field.id === "mobile"
            ? ("phone" as const)
            : ("short_text" as const),
      label: field.label,
      description: null,
      required: field.required,
    }));
}

/** The answer key for a contact detail. */
export function collectAnswerKey(fieldId: string): string {
  return `c_${fieldId}`;
}

/** The public link is closed once the close date has passed. */
export function isPastCloseDate(
  settings: QuestionnaireSettings,
  now: Date = new Date(),
): boolean {
  if (!settings.closeOn) return false;
  const end = Date.parse(`${settings.closeOn}T23:59:59.999Z`);
  return Number.isFinite(end) && now.getTime() > end;
}
