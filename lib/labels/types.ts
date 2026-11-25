export type ConversationLabel = {
  id: string;
  name: string;
  color: string;
  aiHint: string | null;
  isActive: boolean;
  createdAt: string;
  /** Created by the AI rather than a person. */
  createdByAi: boolean;
  /** An AI-created label a person has not yet looked at. Cosmetic: it never blocks use. */
  needsReview: boolean;
};

export type LabelsPageData = {
  teamId: string;
  teamName: string;
  labels: ConversationLabel[];
  canManage: boolean;
  /** Whether the AI may create new labels for this business. */
  aiLabelCreationEnabled: boolean;
};

export type LabelsPageError = {
  message: string;
  denied?: boolean;
};

export type LabelMutationResult = {
  error?: string;
  success?: string;
  label?: ConversationLabel;
};

export type LabelInput = {
  name: string;
  color: string;
  aiHint?: string | null;
  isActive?: boolean;
};
