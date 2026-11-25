import type {
  AnswerValue,
  AutomationTrigger,
  HeadlineMetric,
  QuestionDefinition,
  QuestionnaireSettings,
  QuestionnaireStatus,
  ResponseSource,
} from "./definitions";

export type {
  AnswerValue,
  QuestionDefinition,
  QuestionnaireStatus,
  ResponseSource,
};

/** Why the business may or may not create, publish and collect right now. */
export type QuestionnaireGateView =
  | { allowed: true }
  | { allowed: false; reason: string };

export type QuestionnaireSummary = {
  id: string;
  title: string;
  status: QuestionnaireStatus;
  questionCount: number;
  /** Which headline score the report shows, and the starter template it began from. */
  metric: HeadlineMetric;
  template: string | null;
  /** The score to print on the list card, when it is scored and has answers. */
  headline: { label: string; value: string } | null;
  responseCount: number;
  publicToken: string;
  createdAt: string;
  updatedAt: string | null;
  lastResponseAt: string | null;
};

export type QuestionnairesPageData = {
  teamId: string;
  teamName: string;
  canManage: boolean;
  /** This business's own switch — what the toggle shows. */
  isEnabled: boolean;
  /** The platform switch, for the maintenance banner. */
  platformEnabled: boolean;
  /** The combined verdict — what create/publish actually do. */
  gate: QuestionnaireGateView;
  /** Whether the plan includes questionnaires, and the lowest plan that does. */
  plan: { included: boolean; minPlanLabel: string };
  questionnaires: QuestionnaireSummary[];
  pagination: { page: number; pageSize: number; total: number };
};

export type QuestionnaireDetail = {
  id: string;
  title: string;
  description: string | null;
  thankYouMessage: string | null;
  questions: QuestionDefinition[];
  settings: QuestionnaireSettings;
  status: QuestionnaireStatus;
  publicToken: string;
  publishedAt: string | null;
  createdAt: string;
  updatedAt: string | null;
  responseCount: number;
};

export type QuestionnaireEditorData = {
  teamId: string;
  teamName: string;
  canManage: boolean;
  gate: QuestionnaireGateView;
  questionnaire: QuestionnaireDetail;
};

export type QuestionnaireResponseRecord = {
  id: string;
  submittedAt: string;
  source: ResponseSource;
  answers: Record<string, AnswerValue>;
  /** Answered through a personal link (vs the shared, anonymous one). */
  personal: boolean;
  conversationId: string | null;
  ticketId: string | null;
  ticketReference: string | null;
  contactName: string | null;
  contactEmail: string | null;
};

/** Per-question roll-up across EVERY response, computed in SQL. */
export type QuestionSummary = {
  questionId: string;
  answered: number;
  /** Choice / yes-no / scale types: how often each value was picked. */
  counts?: Array<{ value: string; count: number }>;
  /** Number and scale types. */
  average?: number | null;
};

export type QuestionnaireResponsesData = {
  teamId: string;
  teamName: string;
  canManage: boolean;
  questionnaire: QuestionnaireDetail;
  responses: QuestionnaireResponseRecord[];
  summaries: QuestionSummary[];
  invitationStats: InvitationStats;
  pagination: { page: number; pageSize: number; total: number };
};

export type QuestionnairePageError = {
  message: string;
  denied?: boolean;
  notFound?: boolean;
};

export type QuestionnaireMutationResult = {
  error?: string;
  success?: string;
  id?: string;
};

export type QuestionnaireSaveInput = {
  title: string;
  description?: string | null;
  thankYouMessage?: string | null;
  questions: QuestionDefinition[];
  settings?: QuestionnaireSettings;
};

/** All the answers a questionnaire has (the latest, up to a cap) for its Report and Customers tabs. */
export type QuestionnaireReportData = {
  teamId: string;
  teamName: string;
  canManage: boolean;
  questionnaire: QuestionnaireDetail;
  responses: QuestionnaireResponseRecord[];
  total: number;
  /** True when there are more responses than `responses` holds. */
  truncated: boolean;
  invitationStats: InvitationStats;
};

/** One page of the Customers tab, filtered and paged on the server. */
export type QuestionnaireCustomersPage = {
  rows: QuestionnaireResponseRecord[];
  /** `total` counts the rows matching the filters, not every response. */
  pagination: { page: number; pageSize: number; total: number };
  /** Every response the questionnaire has, whatever the filters. */
  overall: number;
};

/** What the public page needs to render a form. */
export type PublicQuestionnaire = {
  token: string;
  title: string;
  description: string | null;
  questions: QuestionDefinition[];
  settings: QuestionnaireSettings;
  businessName: string;
};

export type PublicQuestionnaireState =
  | { state: "open"; questionnaire: PublicQuestionnaire }
  | { state: "closed"; title: string; businessName: string }
  | { state: "already_answered"; title: string; businessName: string }
  | { state: "unavailable"; title: string; businessName: string }
  | { state: "not_found" };

export type PublicSubmitResult =
  | { ok: true; thankYouMessage: string | null }
  | { ok: false; error: string; fieldErrors?: Record<string, string> };

export type QuestionnaireAutomationView = {
  trigger: AutomationTrigger;
  isEnabled: boolean;
  questionnaireId: string | null;
  /** The chosen questionnaire, when it still exists. */
  questionnaireTitle: string | null;
  /** False when the chosen questionnaire is a draft or closed — nothing sends. */
  questionnairePublished: boolean;
  message: string | null;
  subject: string | null;
};

export type QuestionnaireAutomationsData = {
  canManage: boolean;
  automations: QuestionnaireAutomationView[];
  /** Published questionnaires the automations can point at. */
  options: Array<{ id: string; title: string }>;
  /** Whether this business can send email at all (ticket automation). */
  emailReady: boolean;
};

export type QuestionnaireAutomationInput = {
  isEnabled: boolean;
  questionnaireId: string | null;
  message?: string | null;
  subject?: string | null;
};

/** Sent vs answered across this questionnaire's personal links. */
export type InvitationStats = {
  sent: number;
  answered: number;
  failed: number;
};
