import type { TicketCounterState } from "@/lib/customer-service/types";

/** Ticket numbering settings shown on Settings → Tickets. */
export type TicketNumberingData = {
  teamId: string;
  /** Configured reference prefix (default "TKT"). Editable at any time. */
  prefix: string;
  /** Configured start number. Locked once the counter is initiated. */
  start: number;
  counter: TicketCounterState;
  canManage: boolean;
};

export type TicketNumberingError = {
  message: string;
  denied?: boolean;
};

export type TicketNumberingInput = {
  prefix: string;
  start: number;
};

export type TicketNumberingSaveResult = {
  success?: string;
  error?: string;
};

export function isTicketNumberingError(
  data: TicketNumberingData | TicketNumberingError,
): data is TicketNumberingError {
  return "message" in data && !("counter" in data);
}
