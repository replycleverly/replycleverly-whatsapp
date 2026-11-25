/**
 * SkipCash API wire types.
 *
 * Reconstructed from the SkipCash Integration Manual + the Merchant Initiated
 * Transactions (MIT) supplement. Fields marked "confirm" below are the ones to
 * verify against the sandbox (dev.skipcash.app) before go-live — see
 * lib/skipcash/README.md.
 */

/** Money is sent as a string with a dot separator and ≤ 2 decimals ("10", "10.24"). */
export type SkipCashAmount = string;

/** Fields shared by the create-payment (CIT) and MIT-charge request bodies. */
export type SkipCashPaymentBase = {
  /** Random UUID per request — randomizes the signature. */
  Uid: string;
  /** The merchant Key ID (public identifier of the signing key). */
  KeyId: string;
  Amount: SkipCashAmount;
  FirstName: string;
  LastName: string;
  Phone: string;
  Email: string;
  /** Our order/reference id (we use it to tie the payment back to an org + period). */
  TransactionId: string;
  /** Pass-through custom field (we store the org id here). */
  Custom1?: string;
};

/** Body for POST /api/v1/payments (customer-initiated, hosted page). */
export type SkipCashCreatePaymentRequest = SkipCashPaymentBase & {
  Street?: string;
  City?: string;
  State?: string;
  Country?: string;
  PostalCode?: string;
  /**
   * Callback URL triggered upon payment completion. When set, it takes
   * priority over the webhook URL configured in the Merchant Portal.
   * Body-only — not part of the signed field list.
   */
  WebhookUrl?: string;
  /**
   * URL the end user is redirected to after payment completion.
   * Body-only — not part of the signed field list.
   */
  ReturnUrl?: string;
  /**
   * When true, the hosted page only shows card entry with "Save Card" checked,
   * tokenizing the card for later MIT charges. Used for the first subscription
   * payment.
   */
  mit?: boolean;
};

/** Body for POST /api/v1/payments/mit (merchant-initiated, no customer present). */
export type SkipCashMitRequest = SkipCashPaymentBase & {
  /** The saved-card token captured on the first payment. */
  TokenId: string;
};

/**
 * A payment record as returned by SkipCash. The create-payment response wraps
 * this in an envelope (see {@link SkipCashEnvelope}); the MIT response returns
 * these fields flat (per the MIT doc sample). We normalize both to this shape.
 */
export type SkipCashPayment = {
  id: string;
  amount: SkipCashAmount;
  /** 2 = Paid. See lib/skipcash/status.ts. */
  statusId: number;
  /** Text form of statusId as returned by the API (e.g. "paid"). */
  status?: string | null;
  /** Always "QAR" per the Get Transaction Details doc. */
  currency?: string | null;
  /** Created datetime, UTC. */
  created?: string | null;
  transactionId: string | null;
  /** Hosted payment page URL — present on create-payment (confirm field name). */
  payUrl?: string | null;
  /** Saved-card token — present once a card is saved/charged. */
  tokenId?: string | null;
  custom1?: string | null;
  visaId?: string | null;
  cardType?: string | null;
  cardNumber?: string | null;
  finishedDate?: string | null;
  recurringSubscriptionId?: string | null;
};

/**
 * SkipCash create-payment envelope. The manual returns a result object plus a
 * return/error code; exact field names to confirm against the sandbox.
 */
export type SkipCashEnvelope<T> = {
  returnCode?: number;
  errorCode?: number;
  error?: string | null;
  errors?: unknown;
  resultObj?: T | null;
};

/** Normalized result of a client call — never throws; callers branch on `ok`. */
export type SkipCashResult<T> =
  | { ok: true; data: T }
  | { ok: false; error: string; status?: number; raw?: unknown };
