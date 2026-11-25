/**
 * The shape of a questionnaire, shared by the server (validation, storage) and
 * the browser (the builder and the public form). Isomorphic on purpose: no
 * "server-only", no DB imports.
 */

export const QUESTION_TYPES = [
  "short_text",
  "long_text",
  "email",
  "phone",
  "number",
  "date",
  "single_choice",
  "multiple_choice",
  "dropdown",
  "yes_no",
  "rating",
  "nps",
  "ranking",
  "likert",
  /** A page break with a title and subtitle. `label` is the title, `description` the subtitle. */
  "section",
] as const;
export type QuestionType = (typeof QUESTION_TYPES)[number];

/** One question as stored in `questionnaires.questions`. */
export type QuestionDefinition = {
  id: string;
  type: QuestionType;
  label: string;
  description?: string | null;
  required: boolean;
  /**
   * Choice types (single_choice, multiple_choice, dropdown), `ranking` (the
   * items to put in order) and `likert` (the answer columns).
   */
  options?: string[];
  /** `likert` only: the rows, each answered from the same options. */
  statements?: string[];
  /** `rating` only: how many points the scale has. Defaults to 5. */
  levels?: RatingLevels;
  /** `rating` only: stars (five levels only) or numbered buttons. */
  symbol?: RatingSymbol;
  /** `rating` only: which headline score this question feeds, if any. */
  metric?: RatingMetric | null;
  /** `nps` only: the captions under the 0 and 10 ends of the scale. */
  leftLabel?: string | null;
  rightLabel?: string | null;
};

export const RATING_LEVELS = [5, 7, 10] as const;
export type RatingLevels = (typeof RATING_LEVELS)[number];
export const RATING_SYMBOLS = ["star", "number"] as const;
export type RatingSymbol = (typeof RATING_SYMBOLS)[number];
export const RATING_METRICS = ["csat", "ces"] as const;
export type RatingMetric = (typeof RATING_METRICS)[number];

/**
 * The one score shown at the top of a questionnaire's report.
 * NPS = % promoters (9-10) - % detractors (0-6), -100 to 100.
 * CSAT = % of answers in the top two points of the scale.
 * CES (customer effort) = the average answer on a 1-7 style scale, higher = easier.
 * "none" is for forms that are not scored (registrations, product surveys).
 */
export const HEADLINE_METRICS = ["none", "nps", "csat", "ces"] as const;
export type HeadlineMetric = (typeof HEADLINE_METRICS)[number];

export const FORM_LAYOUTS = ["clean", "banner", "centered"] as const;
export type FormLayout = (typeof FORM_LAYOUTS)[number];

/** One piece of contact information the form asks for before the questions. */
export type CollectField = {
  /** Stable key. The answer is stored under `c_<id>`. */
  id: string;
  label: string;
  enabled: boolean;
  required: boolean;
  /** Added by the business rather than one of the built-in three. */
  custom?: boolean;
};

export type FormLook = {
  /** Name shown beside the logo. Null falls back to the business name. */
  company: string | null;
  /** A small image as a data URL, or null for no logo. */
  logo: string | null;
  accent: string;
  formColor: string;
  backgroundColor: string;
  layout: FormLayout;
};

/**
 * Everything about a questionnaire that is not a question. Stored as one
 * reserved entry in the `questions` jsonb array (see settings.ts) so it needs
 * no new column.
 */
export type QuestionnaireSettings = {
  metric: HeadlineMetric;
  look: FormLook;
  collect: CollectField[];
  /** YYYY-MM-DD: the form stops accepting answers after this day. */
  closeOn: string | null;
  showProgress: boolean;
  shuffle: boolean;
  /** Which starter template it began from, for the card artwork. */
  template: string | null;
};

export const DEFAULT_COLLECT_FIELDS: CollectField[] = [
  { id: "name", label: "Name", enabled: true, required: false },
  { id: "email", label: "Email", enabled: true, required: false },
  { id: "mobile", label: "Mobile", enabled: false, required: false },
];

export const DEFAULT_LOOK: FormLook = {
  company: null,
  logo: null,
  accent: "#1A35D8",
  formColor: "#FFFFFF",
  backgroundColor: "#F1F5F9",
  layout: "clean",
};

export function defaultSettings(): QuestionnaireSettings {
  return {
    metric: "none",
    look: { ...DEFAULT_LOOK },
    collect: DEFAULT_COLLECT_FIELDS.map((field) => ({ ...field })),
    closeOn: null,
    showProgress: true,
    shuffle: false,
    template: null,
  };
}

/** A stored answer: text, a list of picked options, or a score. */
export type AnswerValue = string | string[] | number;

export const QUESTIONNAIRE_STATUSES = ["draft", "published", "closed"] as const;
export type QuestionnaireStatus = (typeof QUESTIONNAIRE_STATUSES)[number];

export const RESPONSE_SOURCES = ["link", "chat", "email"] as const;
export type ResponseSource = (typeof RESPONSE_SOURCES)[number];

export const INVITATION_CHANNELS = ["chat", "email"] as const;
export type InvitationChannel = (typeof INVITATION_CHANNELS)[number];

export const INVITATION_TRIGGERS = [
  "manual",
  "conversation_resolved",
  "ticket_closed",
] as const;
export type InvitationTrigger = (typeof INVITATION_TRIGGERS)[number];

export const INVITATION_STATUSES = ["pending", "sent", "failed"] as const;
export type InvitationStatus = (typeof INVITATION_STATUSES)[number];

/** The automatic-send triggers a business can configure. */
export const AUTOMATION_TRIGGERS = [
  "conversation_resolved",
  "ticket_closed",
] as const;
export type AutomationTrigger = (typeof AUTOMATION_TRIGGERS)[number];

/**
 * What goes with the link when the business hasn't written its own words.
 * Placeholders use the same single-brace style as the ticket email templates
 * (lib/customer-service/email-templates.ts). The link itself is always
 * appended on its own line, so a custom message can never lose it.
 */
export const TEMPLATE_PLACEHOLDERS = [
  "{customer_name}",
  "{business_name}",
  "{questionnaire}",
  "{ticket_id}",
] as const;

export const DEFAULT_CHAT_MESSAGE =
  "We'd love your feedback. Could you take a moment to answer a few quick questions?";
export const DEFAULT_EMAIL_SUBJECT = "A few quick questions from {business_name}";
export const DEFAULT_EMAIL_MESSAGE =
  "Hi {customer_name},\n\nThanks for getting in touch with {business_name}. We'd love to hear how it went. It only takes a minute.";

export const AUTOMATION_LIMITS = { messageMax: 1000, subjectMax: 200 } as const;

/** Builder labels, in the order the "Add question" menu lists them. */
export const QUESTION_TYPE_LABELS: Record<QuestionType, string> = {
  short_text: "Short answer",
  long_text: "Paragraph",
  email: "Email",
  phone: "Phone number",
  number: "Number",
  date: "Date",
  single_choice: "Multiple choice (one answer)",
  multiple_choice: "Checkboxes (several answers)",
  dropdown: "Dropdown",
  yes_no: "Yes / No",
  rating: "Rating",
  nps: "Net Promoter Score",
  ranking: "Ranking",
  likert: "Likert",
  section: "Section",
};

export const CHOICE_TYPES: ReadonlySet<QuestionType> = new Set([
  "single_choice",
  "multiple_choice",
  "dropdown",
]);

export function isChoiceType(type: QuestionType): boolean {
  return CHOICE_TYPES.has(type);
}

/** Types that carry an `options` list (choices, the items to rank, likert columns). */
export function hasOptions(type: QuestionType): boolean {
  return isChoiceType(type) || type === "ranking" || type === "likert";
}

/** Types a respondent answers. A section is only a heading. */
export function isAnswerable(type: QuestionType): boolean {
  return type !== "section";
}

/** Questions without the section headings. */
export function answerableQuestions(
  questions: QuestionDefinition[],
): QuestionDefinition[] {
  return questions.filter((question) => isAnswerable(question.type));
}

export function ratingLevels(question: Pick<QuestionDefinition, "levels">): RatingLevels {
  return question.levels === 7 || question.levels === 10 ? question.levels : 5;
}

/** The lowest and highest score a rating or NPS question accepts. */
export function scaleOf(
  question: Pick<QuestionDefinition, "type" | "levels">,
): [number, number] | null {
  if (question.type === "nps") return [0, 10];
  if (question.type === "rating") return [1, ratingLevels(question)];
  return null;
}

/** The default score range of the numeric-scale types (rating levels can vary: see `scaleOf`). */
export const SCALE_RANGE: Partial<Record<QuestionType, [number, number]>> = {
  rating: [1, 5],
  nps: [0, 10],
};

export const QUESTIONNAIRE_LIMITS = {
  titleMax: 200,
  descriptionMax: 2000,
  thankYouMax: 1000,
  questionsMax: 50,
  sectionsMax: 20,
  statementsMax: 15,
  likertOptionsMax: 10,
  collectFieldsMax: 12,
  collectLabelMax: 60,
  companyMax: 120,
  logoMax: 250_000,
  captionMax: 60,
  labelMax: 500,
  questionDescriptionMax: 1000,
  optionsMax: 30,
  optionMax: 200,
  shortAnswerMax: 500,
  longAnswerMax: 5000,
} as const;

export const STATUS_LABELS: Record<QuestionnaireStatus, string> = {
  draft: "Draft",
  published: "Accepting responses",
  closed: "Closed",
};

/** Public link path for a questionnaire token. */
export function publicQuestionnairePath(token: string): string {
  return `/public/q/${token}`;
}
