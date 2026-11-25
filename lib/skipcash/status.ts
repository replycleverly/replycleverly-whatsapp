/**
 * SkipCash payment status codes (statusId), per the "Get Transaction Details"
 * doc: 0 new, 1 pending, 2 paid, 3 canceled, 4 failed, 5 rejected, 6 refunded,
 * 7 pending refund, 8 refund failed, 12 customer started the payment process
 * (resets to 0 within ~2 minutes if not completed).
 *
 * Billing logic only ever *acts* on PAID; every non-paid status is treated as
 * "not yet paid" (pending), so an unexpected code never mis-activates or
 * wrongly cancels an account.
 */

export const SKIPCASH_STATUS = {
  NEW: 0,
  PENDING: 1,
  PAID: 2,
  CANCELED: 3,
  FAILED: 4,
  REJECTED: 5,
  REFUNDED: 6,
  PENDING_REFUND: 7,
  REFUND_FAILED: 8,
  /** Customer opened the hosted page; resets to NEW after ~2min if abandoned. */
  STARTED: 12,
} as const;

export type SkipCashStatusId = number;

/** The only status we act on affirmatively. Exact, confirmed. */
export function isPaid(statusId: SkipCashStatusId | null | undefined): boolean {
  return statusId === SKIPCASH_STATUS.PAID;
}

/**
 * Best-effort "this attempt is terminally not going to succeed" check, used to
 * decide whether a recurring charge should count as a dunning failure now vs be
 * retried. Conservative: only the codes we're reasonably confident are terminal.
 * Confirm the enum before tightening this.
 */
export function isTerminalFailure(statusId: SkipCashStatusId | null | undefined): boolean {
  return (
    statusId === SKIPCASH_STATUS.CANCELED ||
    statusId === SKIPCASH_STATUS.FAILED ||
    statusId === SKIPCASH_STATUS.REJECTED
  );
}

/** Human-readable label for logging/UI. */
export function statusLabel(statusId: SkipCashStatusId | null | undefined): string {
  switch (statusId) {
    case SKIPCASH_STATUS.NEW:
      return "New";
    case SKIPCASH_STATUS.PENDING:
      return "Pending";
    case SKIPCASH_STATUS.PAID:
      return "Paid";
    case SKIPCASH_STATUS.CANCELED:
      return "Canceled";
    case SKIPCASH_STATUS.FAILED:
      return "Failed";
    case SKIPCASH_STATUS.REJECTED:
      return "Rejected";
    case SKIPCASH_STATUS.REFUNDED:
      return "Refunded";
    case SKIPCASH_STATUS.PENDING_REFUND:
      return "Pending refund";
    case SKIPCASH_STATUS.REFUND_FAILED:
      return "Refund failed";
    case SKIPCASH_STATUS.STARTED:
      return "Payment started";
    default:
      return `Unknown (${statusId ?? "null"})`;
  }
}

/**
 * Still in flight from the customer's point of view — the hosted page was
 * opened or the charge is processing; worth re-checking shortly.
 */
export function isInFlight(statusId: SkipCashStatusId | null | undefined): boolean {
  return (
    statusId === SKIPCASH_STATUS.NEW ||
    statusId === SKIPCASH_STATUS.PENDING ||
    statusId === SKIPCASH_STATUS.STARTED
  );
}
