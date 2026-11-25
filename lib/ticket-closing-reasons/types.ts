export type TicketClosingReason = {
  id: string;
  label: string;
  isActive: boolean;
  createdAt: string;
};

export type TicketClosingReasonsPageData = {
  teamId: string;
  teamName: string;
  reasons: TicketClosingReason[];
  canManage: boolean;
  /** Non-blocking guideline shown in the UI, not enforced server-side as a hard cap. */
  softLimit: number;
};

export type TicketClosingReasonsPageError = {
  message: string;
  denied?: boolean;
};

export type TicketClosingReasonMutationResult = {
  error?: string;
  success?: string;
  /** Set when the soft limit was crossed — UI should show this without blocking. */
  warning?: string;
  reason?: TicketClosingReason;
};

export type TicketClosingReasonInput = {
  label: string;
};
