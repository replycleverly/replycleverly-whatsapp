/**
 * The rules for what a questionnaire may contain and what an answer to it may
 * be. Isomorphic: the server runs these on every write and every submission
 * (that is the enforcement), and the browser runs the same functions so the
 * builder and the public form can show the reason before anything is sent.
 */

import {
  hasOptions,
  QUESTION_TYPES,
  QUESTIONNAIRE_LIMITS as L,
  RATING_LEVELS,
  RATING_METRICS,
  RATING_SYMBOLS,
  scaleOf,
  type AnswerValue,
  type QuestionDefinition,
  type QuestionType,
  type QuestionnaireSettings,
  type RatingLevels,
} from "./definitions";
import { normalizeSettings } from "./settings";

export type QuestionnaireContentInput = {
  title: string;
  description?: string | null;
  thankYouMessage?: string | null;
  questions: QuestionDefinition[];
  settings?: QuestionnaireSettings;
};

export type NormalizedQuestionnaireContent = {
  title: string;
  description: string | null;
  thankYouMessage: string | null;
  questions: QuestionDefinition[];
  settings: QuestionnaireSettings;
};

const QUESTION_ID_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const PHONE_PATTERN = /^\+?[0-9 ()./-]{5,30}$/;
const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

function optionalText(value: unknown, max: number): string | null | false {
  if (value === undefined || value === null) return null;
  if (typeof value !== "string") return false;
  const trimmed = value.trim();
  if (trimmed.length > max) return false;
  return trimmed || null;
}

/** Validate and tidy a question list. Returns the first problem it finds. */
export function normalizeQuestions(
  raw: unknown,
): { questions: QuestionDefinition[] } | { error: string } {
  if (!Array.isArray(raw)) {
    return { error: "The questions could not be read. Reload and try again." };
  }
  const sectionCount = raw.filter(
    (item) => (item as { type?: unknown } | null)?.type === "section",
  ).length;
  if (raw.length - sectionCount > L.questionsMax) {
    return { error: `A questionnaire can have at most ${L.questionsMax} questions.` };
  }
  if (sectionCount > L.sectionsMax) {
    return { error: `A questionnaire can have at most ${L.sectionsMax} sections.` };
  }

  const seenIds = new Set<string>();
  const questions: QuestionDefinition[] = [];

  let questionNumber = 0;
  let sectionNumber = 0;
  for (const item of raw) {
    const isSection =
      !!item && typeof item === "object" && (item as { type?: unknown }).type === "section";
    if (isSection) sectionNumber += 1;
    else questionNumber += 1;
    const position = isSection
      ? `Section ${sectionNumber}`
      : `Question ${questionNumber}`;
    if (!item || typeof item !== "object") {
      return { error: `${position} could not be read.` };
    }
    const q = item as Record<string, unknown>;

    const id = typeof q.id === "string" ? q.id : "";
    if (!QUESTION_ID_PATTERN.test(id) || seenIds.has(id)) {
      return { error: `${position} could not be read. Reload and try again.` };
    }
    seenIds.add(id);

    const type = q.type as QuestionType;
    if (!QUESTION_TYPES.includes(type)) {
      return { error: `${position} has an unknown question type.` };
    }

    const label = typeof q.label === "string" ? q.label.trim() : "";
    // A section's label is its title, which may be left empty.
    if (!label && type !== "section") {
      return { error: `${position} needs a question.` };
    }
    if (label.length > L.labelMax) {
      return {
        error: `${position} must be ${L.labelMax} characters or fewer.`,
      };
    }

    const description = optionalText(q.description, L.questionDescriptionMax);
    if (description === false) {
      return {
        error: `${position}'s help text must be ${L.questionDescriptionMax} characters or fewer.`,
      };
    }

    const question: QuestionDefinition = {
      id,
      type,
      label,
      description,
      required: type === "section" ? false : q.required === true,
    };

    if (type === "section") {
      questions.push(question);
      continue;
    }

    if (type === "rating") {
      const levels = (q.levels === undefined ? 5 : q.levels) as RatingLevels;
      if (!RATING_LEVELS.includes(levels)) {
        return { error: `${position} must have 5, 7 or 10 levels.` };
      }
      question.levels = levels;
      const symbol = q.symbol === undefined ? "star" : q.symbol;
      if (!RATING_SYMBOLS.includes(symbol as (typeof RATING_SYMBOLS)[number])) {
        return { error: `${position} must use stars or numbers.` };
      }
      // Stars only make sense on the five-point scale.
      question.symbol = levels === 5 ? (symbol as "star" | "number") : "number";
      if (q.metric !== undefined && q.metric !== null) {
        if (!RATING_METRICS.includes(q.metric as (typeof RATING_METRICS)[number])) {
          return { error: `${position} can count towards CSAT or CES only.` };
        }
        question.metric = q.metric as "csat" | "ces";
      } else {
        question.metric = null;
      }
    }

    if (type === "nps") {
      const left = optionalText(q.leftLabel, L.captionMax);
      const right = optionalText(q.rightLabel, L.captionMax);
      if (left === false || right === false) {
        return {
          error: `${position}'s captions must be ${L.captionMax} characters or fewer.`,
        };
      }
      question.leftLabel = left;
      question.rightLabel = right;
    }

    if (type === "likert") {
      if (!Array.isArray(q.statements)) {
        return { error: `${position} needs at least one statement.` };
      }
      const statements = q.statements
        .map((statement) => (typeof statement === "string" ? statement.trim() : ""))
        .filter(Boolean);
      if (statements.length < 1) {
        return { error: `${position} needs at least one statement.` };
      }
      if (statements.length > L.statementsMax) {
        return {
          error: `${position} can have at most ${L.statementsMax} statements.`,
        };
      }
      if (statements.some((statement) => statement.length > L.labelMax)) {
        return {
          error: `${position}'s statements must be ${L.labelMax} characters or fewer.`,
        };
      }
      question.statements = statements;
    }

    if (hasOptions(type)) {
      if (!Array.isArray(q.options)) {
        return { error: `${position} needs at least two options.` };
      }
      const options = q.options
        .map((option) => (typeof option === "string" ? option.trim() : ""))
        .filter(Boolean);
      if (options.length < 2) {
        return { error: `${position} needs at least two options.` };
      }
      const optionsMax = type === "likert" ? L.likertOptionsMax : L.optionsMax;
      if (options.length > optionsMax) {
        return {
          error: `${position} can have at most ${optionsMax} options.`,
        };
      }
      if (options.some((option) => option.length > L.optionMax)) {
        return {
          error: `${position}'s options must be ${L.optionMax} characters or fewer.`,
        };
      }
      const lowered = options.map((option) => option.toLowerCase());
      if (new Set(lowered).size !== lowered.length) {
        return { error: `${position} has the same option twice.` };
      }
      question.options = options;
    }

    questions.push(question);
  }

  return { questions };
}

/** Validate and tidy the whole editable content of a questionnaire. */
export function normalizeQuestionnaireContent(
  input: QuestionnaireContentInput,
): NormalizedQuestionnaireContent | { error: string } {
  const title = typeof input.title === "string" ? input.title.trim() : "";
  if (!title) {
    return { error: "Give the questionnaire a title." };
  }
  if (title.length > L.titleMax) {
    return { error: `The title must be ${L.titleMax} characters or fewer.` };
  }

  const description = optionalText(input.description, L.descriptionMax);
  if (description === false) {
    return {
      error: `The description must be ${L.descriptionMax} characters or fewer.`,
    };
  }

  const thankYouMessage = optionalText(input.thankYouMessage, L.thankYouMax);
  if (thankYouMessage === false) {
    return {
      error: `The thank-you message must be ${L.thankYouMax} characters or fewer.`,
    };
  }

  const normalized = normalizeQuestions(input.questions);
  if ("error" in normalized) return normalized;

  const settings = normalizeSettings(input.settings);
  if ("error" in settings) return settings;

  return {
    title,
    description,
    thankYouMessage,
    questions: normalized.questions,
    settings: settings.settings,
  };
}

function isBlank(value: unknown): boolean {
  if (value === undefined || value === null) return true;
  if (typeof value === "string") return value.trim() === "";
  if (Array.isArray(value)) return value.length === 0;
  return false;
}

/**
 * Check one answer against its question. Returns the tidied value, `null` for
 * a skipped optional question, or the reason it was refused.
 */
export function normalizeAnswer(
  question: QuestionDefinition,
  raw: unknown,
): { value: AnswerValue | null } | { error: string } {
  if (question.type === "section") return { value: null };

  if (question.type === "likert") return normalizeLikert(question, raw);

  if (isBlank(raw)) {
    return question.required
      ? { error: "This question is required." }
      : { value: null };
  }

  switch (question.type) {
    case "short_text":
    case "long_text": {
      if (typeof raw !== "string") return { error: "Enter some text." };
      const max =
        question.type === "short_text" ? L.shortAnswerMax : L.longAnswerMax;
      const text = raw.trim();
      if (text.length > max) {
        return { error: `Keep this to ${max} characters or fewer.` };
      }
      return { value: text };
    }
    case "email": {
      const text = typeof raw === "string" ? raw.trim() : "";
      if (!EMAIL_PATTERN.test(text) || text.length > 254) {
        return { error: "Enter a valid email address." };
      }
      return { value: text };
    }
    case "phone": {
      const text = typeof raw === "string" ? raw.trim() : "";
      if (!PHONE_PATTERN.test(text)) {
        return { error: "Enter a valid phone number." };
      }
      return { value: text };
    }
    case "number": {
      const parsed =
        typeof raw === "number" ? raw : typeof raw === "string" ? Number(raw.trim()) : NaN;
      if (!Number.isFinite(parsed)) return { error: "Enter a number." };
      return { value: parsed };
    }
    case "date": {
      const text = typeof raw === "string" ? raw.trim() : "";
      if (!DATE_PATTERN.test(text) || Number.isNaN(Date.parse(text))) {
        return { error: "Enter a valid date." };
      }
      return { value: text };
    }
    case "single_choice":
    case "dropdown": {
      if (typeof raw !== "string" || !question.options?.includes(raw)) {
        return { error: "Choose one of the options." };
      }
      return { value: raw };
    }
    case "multiple_choice": {
      if (
        !Array.isArray(raw) ||
        raw.some(
          (item) => typeof item !== "string" || !question.options?.includes(item),
        )
      ) {
        return { error: "Choose from the options shown." };
      }
      // Keep the builder's order and drop repeats, so answers group cleanly.
      const picked = new Set(raw as string[]);
      return {
        value: (question.options ?? []).filter((option) => picked.has(option)),
      };
    }
    case "yes_no": {
      if (raw !== "yes" && raw !== "no") return { error: "Choose Yes or No." };
      return { value: raw };
    }
    case "rating":
    case "nps": {
      const [min, max] = scaleOf(question) ?? [0, 0];
      const score = typeof raw === "number" ? raw : Number(raw);
      if (!Number.isInteger(score) || score < min || score > max) {
        return { error: `Choose a score from ${min} to ${max}.` };
      }
      return { value: score };
    }
    case "ranking": {
      const options = question.options ?? [];
      if (
        !Array.isArray(raw) ||
        raw.length !== options.length ||
        new Set(raw as unknown[]).size !== options.length ||
        raw.some((item) => typeof item !== "string" || !options.includes(item))
      ) {
        return { error: "Put every option in order." };
      }
      return { value: raw as string[] };
    }
  }
}

/**
 * A likert answer is one chosen option per statement, in statement order; a
 * statement the respondent skipped is an empty string. Required means every
 * statement is answered.
 */
function normalizeLikert(
  question: QuestionDefinition,
  raw: unknown,
): { value: AnswerValue | null } | { error: string } {
  const statements = question.statements ?? [];
  const options = question.options ?? [];
  const picked = Array.isArray(raw) ? raw : [];

  if (picked.every((item) => item === undefined || item === null || item === "")) {
    return question.required
      ? { error: "This question is required." }
      : { value: null };
  }
  if (
    picked.length > statements.length ||
    picked.some(
      (item) =>
        item !== undefined &&
        item !== null &&
        item !== "" &&
        (typeof item !== "string" || !options.includes(item)),
    )
  ) {
    return { error: "Choose from the answers shown." };
  }
  const value = statements.map((_, index) => {
    const item = picked[index];
    return typeof item === "string" ? item : "";
  });
  if (question.required && value.some((item) => item === "")) {
    return { error: "Answer every statement." };
  }
  return { value };
}

/**
 * Check a whole submission. Answers to questions that no longer exist are
 * dropped rather than refused: the form may have been edited while the
 * respondent had it open, and their other answers are still worth keeping.
 */
export function normalizeSubmission(
  questions: QuestionDefinition[],
  raw: unknown,
):
  | { answers: Record<string, AnswerValue> }
  | { error: string; fieldErrors: Record<string, string> } {
  const input =
    raw && typeof raw === "object" && !Array.isArray(raw)
      ? (raw as Record<string, unknown>)
      : {};

  const answers: Record<string, AnswerValue> = {};
  const fieldErrors: Record<string, string> = {};

  for (const question of questions) {
    if (question.type === "section") continue;
    const result = normalizeAnswer(question, input[question.id]);
    if ("error" in result) {
      fieldErrors[question.id] = result.error;
    } else if (result.value !== null) {
      answers[question.id] = result.value;
    }
  }

  if (Object.keys(fieldErrors).length > 0) {
    return {
      error: "Some answers need attention before you can submit.",
      fieldErrors,
    };
  }

  return { answers };
}

/** Human-readable form of a stored answer, for tables and the CSV export. */
export function formatAnswer(
  question: Pick<QuestionDefinition, "type" | "statements"> | undefined,
  value: AnswerValue | undefined,
): string {
  if (value === undefined || value === null) return "";
  if (question?.type === "likert" && Array.isArray(value)) {
    return value
      .map((item, index) => `${question.statements?.[index] ?? index + 1}: ${item || "-"}`)
      .join("; ");
  }
  if (question?.type === "ranking" && Array.isArray(value)) {
    return value.map((item, index) => `${index + 1}. ${item}`).join(", ");
  }
  if (Array.isArray(value)) return value.join(", ");
  if (question?.type === "yes_no") return value === "yes" ? "Yes" : "No";
  return String(value);
}
