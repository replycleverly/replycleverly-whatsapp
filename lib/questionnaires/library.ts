/**
 * The recommended questions offered beside the builder, and the starter
 * templates built from them. Isomorphic: the builder reads the library, and
 * the server builds a template into a new questionnaire.
 */

import {
  defaultSettings,
  type HeadlineMetric,
  type QuestionDefinition,
  type QuestionnaireSettings,
  type QuestionType,
  type RatingLevels,
  type RatingMetric,
  type RatingSymbol,
} from "./definitions";
import { newQuestionId } from "./ids";

export const LIBRARY_CATEGORIES = [
  "NPS",
  "Satisfaction",
  "Effort",
  "Support",
  "Staff",
  "Value",
  "Product",
  "Follow-up",
] as const;
export type LibraryCategory = (typeof LIBRARY_CATEGORIES)[number];

export type LibraryQuestion = {
  id: string;
  category: LibraryCategory;
  type: QuestionType;
  /** `{company}` is replaced with the business name. */
  label: string;
  options?: string[];
  statements?: string[];
  levels?: RatingLevels;
  symbol?: RatingSymbol;
  metric?: RatingMetric;
};

const YES_NO = ["Yes", "No"];

export const LIBRARY: LibraryQuestion[] = [
  { id: "nps", category: "NPS", type: "nps", label: "How likely are you to recommend {company} to a friend or colleague?" },
  { id: "why", category: "NPS", type: "long_text", label: "What is the main reason for your score?" },
  { id: "nps2", category: "NPS", type: "nps", label: "How likely are you to buy from {company} again?" },
  { id: "csat", category: "Satisfaction", type: "rating", label: "How satisfied are you with your overall experience?", metric: "csat" },
  { id: "clean", category: "Satisfaction", type: "rating", label: "How would you rate the quality of what you received?", metric: "csat" },
  {
    id: "agree",
    category: "Satisfaction",
    type: "likert",
    label: "How much do you agree with these statements?",
    statements: ["Staff were helpful", "My issue was resolved quickly", "Communication was clear"],
    options: ["Strongly disagree", "Disagree", "Neutral", "Agree", "Strongly agree"],
  },
  { id: "ease", category: "Effort", type: "rating", label: "How easy was it to get what you needed?", metric: "ces", levels: 7, symbol: "number" },
  { id: "ces2", category: "Effort", type: "rating", label: "The company made it easy for me to handle my issue.", metric: "ces", levels: 7, symbol: "number" },
  { id: "whyeasy", category: "Effort", type: "long_text", label: "What made it easy or difficult?" },
  { id: "resolved", category: "Support", type: "single_choice", label: "Was your issue resolved?", options: YES_NO },
  { id: "speed", category: "Support", type: "rating", label: "How would you rate the speed of our reply?" },
  { id: "helpful", category: "Support", type: "rating", label: "How helpful was the person or AI agent who assisted you?" },
  { id: "ai", category: "Support", type: "rating", label: "How helpful was our AI assistant?" },
  { id: "channel", category: "Support", type: "single_choice", label: "How did you contact us?", options: ["WhatsApp", "Instagram", "Facebook", "Email", "Phone", "Website chat"] },
  { id: "wait", category: "Support", type: "single_choice", label: "How long did you wait for a reply?", options: ["Under 1 minute", "1 to 5 minutes", "5 to 30 minutes", "More than 30 minutes"] },
  { id: "human", category: "Support", type: "single_choice", label: "Did you need to speak to a person?", options: YES_NO },
  { id: "friendly", category: "Staff", type: "rating", label: "How friendly was our team?" },
  { id: "knowledge", category: "Staff", type: "rating", label: "How knowledgeable was the person who helped you?" },
  { id: "thanks", category: "Staff", type: "long_text", label: "Is there anyone on our team you would like to thank?" },
  { id: "value", category: "Value", type: "rating", label: "How would you rate the value for money?" },
  { id: "price", category: "Value", type: "single_choice", label: "How do you feel about our prices?", options: ["Too high", "About right", "Great value"] },
  { id: "compare", category: "Value", type: "single_choice", label: "How do we compare with other options you considered?", options: ["Better", "About the same", "Worse", "I did not compare"] },
  { id: "like", category: "Product", type: "single_choice", label: "What do you like most about {company}?", options: ["Quality", "Price", "Service", "Speed"] },
  { id: "better", category: "Product", type: "long_text", label: "What is one thing we could do better?" },
  { id: "again", category: "Product", type: "single_choice", label: "Would you choose {company} again?", options: YES_NO },
  { id: "first", category: "Product", type: "single_choice", label: "Is this your first time with {company}?", options: YES_NO },
  { id: "heard", category: "Product", type: "single_choice", label: "How did you hear about {company}?", options: ["Friend or family", "Social media", "Search", "Advert", "Other"] },
  { id: "rank", category: "Product", type: "ranking", label: "Rank what matters most to you", options: ["Quality", "Price", "Speed", "Service"] },
  { id: "visit", category: "Product", type: "date", label: "When did you last use our service?" },
  { id: "enjoy", category: "Product", type: "single_choice", label: "What did you enjoy most?", options: ["Content", "Venue", "Speakers", "Networking", "Food"] },
  { id: "contactok", category: "Follow-up", type: "single_choice", label: "May we contact you about your feedback?", options: YES_NO },
  { id: "followup", category: "Follow-up", type: "long_text", label: "Is there anything you would like us to follow up on?" },
  { id: "session", category: "Follow-up", type: "single_choice", label: "Which session will you attend?", options: ["Morning", "Afternoon", "Evening"] },
  { id: "prefdate", category: "Follow-up", type: "date", label: "Which date works best for you?" },
  { id: "notes", category: "Follow-up", type: "long_text", label: "Is there anything we should know?" },
];

const BY_ID = new Map(LIBRARY.map((entry) => [entry.id, entry]));

export function libraryEntry(id: string): LibraryQuestion | undefined {
  return BY_ID.get(id);
}

/** A fresh question (new id) from a library entry. */
export function questionFromLibrary(
  entry: LibraryQuestion,
  company: string,
): QuestionDefinition {
  const question: QuestionDefinition = {
    id: newQuestionId(),
    type: entry.type,
    label: entry.label.replace(/\{company\}/g, company || "us"),
    description: null,
    required: entry.type === "nps",
  };
  if (entry.options) question.options = [...entry.options];
  if (entry.statements) question.statements = [...entry.statements];
  if (entry.type === "rating") {
    question.levels = entry.levels ?? 5;
    question.symbol = entry.symbol ?? "star";
    question.metric = entry.metric ?? null;
  }
  return question;
}

export type QuestionnaireTemplate = {
  key: string;
  name: string;
  /** Short label printed on the card artwork. */
  short: string;
  description: string;
  metric: HeadlineMetric;
  items: string[];
};

export const TEMPLATES: QuestionnaireTemplate[] = [
  { key: "nps", name: "NPS survey", short: "NPS survey", description: "Measure loyalty in two questions", metric: "nps", items: ["nps", "why"] },
  { key: "csat", name: "Satisfaction (CSAT)", short: "Satisfaction", description: "Share of happy customers", metric: "csat", items: ["csat", "clean", "better"] },
  { key: "ces", name: "Effort (CES)", short: "Effort", description: "How easy was it for them?", metric: "ces", items: ["ces2", "whyeasy", "better"] },
  { key: "support", name: "After support", short: "After support", description: "Send when a ticket closes", metric: "csat", items: ["resolved", "speed", "helpful", "csat", "better"] },
  { key: "service", name: "Service feedback", short: "Service", description: "Rate the service they got", metric: "csat", items: ["friendly", "knowledge", "wait", "csat", "better"] },
  { key: "cx", name: "Customer experience", short: "Experience", description: "NPS, satisfaction and effort", metric: "nps", items: ["nps", "csat", "ease", "like", "better"] },
  { key: "product", name: "Product feedback", short: "Product", description: "Find what to improve next", metric: "none", items: ["like", "rank", "better", "again"] },
  { key: "event", name: "Event feedback", short: "Event", description: "How did the event go?", metric: "csat", items: ["csat", "enjoy", "agree", "better", "again"] },
  { key: "reg", name: "Registration", short: "Registration", description: "Sign people up for anything", metric: "none", items: ["session", "prefdate", "notes"] },
];

export function templateByKey(key: string): QuestionnaireTemplate | undefined {
  return TEMPLATES.find((template) => template.key === key);
}

/** An empty first section, so every questionnaire starts with one page. */
export function newSection(): QuestionDefinition {
  return {
    id: newQuestionId(),
    type: "section",
    label: "",
    description: null,
    required: false,
  };
}

/** Questions and settings for a new questionnaire built from a template. */
export function buildTemplate(
  key: string,
  company: string,
): { title: string; questions: QuestionDefinition[]; settings: QuestionnaireSettings } | null {
  const template = templateByKey(key);
  if (!template) return null;
  const questions: QuestionDefinition[] = [];
  for (const id of template.items) {
    const entry = libraryEntry(id);
    if (entry) questions.push(questionFromLibrary(entry, company));
  }
  const settings = defaultSettings();
  settings.metric = template.metric;
  settings.template = template.key;
  return { title: template.name, questions, settings };
}
