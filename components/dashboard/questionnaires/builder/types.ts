import type {
  QuestionDefinition,
  QuestionnaireSettings,
} from "@/lib/questionnaires/definitions";

/** The whole editable questionnaire while it is open in the builder. */
export type Draft = {
  title: string;
  description: string;
  thankYouMessage: string;
  questions: QuestionDefinition[];
  settings: QuestionnaireSettings;
};

export const LIBRARY_DRAG_TYPE = "application/x-rc-library";
export const ITEM_DRAG_TYPE = "application/x-rc-item";
