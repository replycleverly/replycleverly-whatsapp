import "server-only";

import { randomUUID } from "node:crypto";

import { normalizeSkipCashState } from "./address";
import { getSkipCashConfig } from "./config";
import { computeSignature, type SignatureField } from "./signature";
import type {
  SkipCashCreatePaymentRequest,
  SkipCashMitRequest,
  SkipCashPayment,
  SkipCashResult,
} from "./types";

/**
 * SkipCash API client (server-only).
 *
 * Encapsulates the entire SkipCash wire contract so the rest of the app never
 * builds signatures or parses provider responses directly:
 *   - createPayment : customer-initiated hosted payment (with save-card for the
 *                     first subscription charge) → returns { id, payUrl }.
 *   - chargeMit     : merchant-initiated recurring charge using a saved token.
 *   - getPayment    : verify a payment's status by id.
 *
 * Every call returns a SkipCashResult and never throws for network/provider
 * errors — callers branch on `ok`.
 *
 * Response parsing is intentionally tolerant: the create-payment response wraps
 * the record in `resultObj` while the MIT response returns fields flat, and the
 * field casing (id vs paymentId, payUrl vs PayUrl) is confirmed per endpoint in
 * lib/skipcash/README.md. {@link normalizePayment} handles all known variants.
 */

/** Input to start a subscription's first payment (org-facing, minimal). */
export type CreatePaymentInput = {
  amount: string;
  firstName: string;
  lastName: string;
  phone: string;
  email: string;
  /** Our reference — encodes org id + billing period. */
  transactionId: string;
  /** Stored in Custom1 (the org id). */
  orgId: string;
  /** Save the card for later recurring MIT charges (first subscription payment). */
  saveCard?: boolean;
  /**
   * Absolute callback URL SkipCash triggers on payment completion. Overrides
   * the webhook URL configured in the Merchant Portal; omitted → portal URL.
   */
  webhookUrl?: string;
  /** Absolute URL the customer is redirected to after the hosted payment page. */
  returnUrl?: string;
  /**
   * Billing address. SkipCash REQUIRES street/city/state/country/postalCode
   * for US, UK, and Canada cards; optional elsewhere. Country is ISO 3166-1
   * alpha-2. Empty parts are omitted from body and signature alike. `state`
   * is passed through normalizeSkipCashState — SkipCash caps State at 2
   * characters, so a full name is reduced to its code or dropped.
   */
  address?: {
    street?: string;
    city?: string;
    state?: string;
    country?: string;
    postalCode?: string;
  };
};

/** Input to charge a saved card with no customer present. */
export type ChargeMitInput = CreatePaymentInput & { tokenId: string };

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

function str(value: unknown): string | null {
  if (typeof value === "string" && value.length > 0) return value;
  if (typeof value === "number") return String(value);
  return null;
}

function num(value: unknown): number | null {
  if (typeof value === "number") return value;
  if (
    typeof value === "string" &&
    value.trim() !== "" &&
    !Number.isNaN(Number(value))
  )
    return Number(value);
  return null;
}

/**
 * Pull a payment record out of a SkipCash response, whether enveloped
 * (`resultObj`) or flat, tolerating id/paymentId and payUrl/PayUrl/url casing.
 */
export function normalizePayment(body: unknown): SkipCashPayment | null {
  if (!isRecord(body)) return null;
  const r = isRecord(body.resultObj) ? body.resultObj : body;

  const id = str(r.id) ?? str(r.paymentId) ?? str(r.PaymentId);
  const statusId = num(r.statusId) ?? num(r.StatusId);
  if (!id || statusId === null) return null;

  return {
    id,
    amount: str(r.amount) ?? str(r.Amount) ?? "0",
    statusId,
    status: str(r.status) ?? str(r.Status),
    currency: str(r.currency) ?? str(r.Currency),
    created: str(r.created) ?? str(r.Created),
    transactionId: str(r.transactionId) ?? str(r.TransactionId),
    payUrl: str(r.payUrl) ?? str(r.PayUrl) ?? str(r.url) ?? str(r.Url),
    tokenId: str(r.tokenId) ?? str(r.TokenId),
    custom1: str(r.custom1) ?? str(r.Custom1),
    visaId: str(r.visaId),
    cardType: str(r.cardType),
    cardNumber: str(r.cardNumber),
    finishedDate: str(r.finishedDate),
    recurringSubscriptionId: str(r.recurringSubscriptionId),
  };
}

async function postSigned(
  path: string,
  body: Record<string, unknown>,
  fields: SignatureField[],
): Promise<SkipCashResult<SkipCashPayment>> {
  const config = getSkipCashConfig();
  const authorization = computeSignature(fields, config.keySecret);

  let response: Response;
  try {
    const url = `${config.apiUrl}${path}`;
    console.log("skipcash postSigned url", url);
    response = await fetch(url, {
      method: "POST",
      headers: {
        Authorization: authorization,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(body),
    });
  } catch (error) {
    console.error("skipcash postSigned error", error);
    return {
      ok: false,
      error: error instanceof Error ? error.message : "network error",
    };
  }

  let json: unknown = null;
  try {
    json = await response.json();
  } catch {
    /* non-JSON body */
  }

  if (!response.ok) {
    const message =
      (isRecord(json) && (str(json.error) ?? str(json.errorMessage))) ||
      `SkipCash ${path} failed (${response.status})`;
    return { ok: false, error: message, status: response.status, raw: json };
  }

  const payment = normalizePayment(json);
  if (!payment) {
    return {
      ok: false,
      error: `Unrecognized SkipCash response from ${path}`,
      status: response.status,
      raw: json,
    };
  }
  return { ok: true, data: payment };
}

/**
 * Create a customer-initiated hosted payment. With `saveCard`, the hosted page
 * tokenizes the card so future cycles can be charged via {@link chargeMit}.
 * Returns the payment (its `payUrl` is where the customer is redirected).
 */
export async function createPayment(
  input: CreatePaymentInput,
): Promise<SkipCashResult<SkipCashPayment>> {
  const config = getSkipCashConfig();
  const address = input.address ?? {};
  // SkipCash rejects a State longer than 2 characters, but the stored address
  // holds what the customer typed ("Doha", "California"). Reduce it to a
  // subdivision code, or omit it — see lib/skipcash/address.ts.
  const state = normalizeSkipCashState(address.state);
  const request: SkipCashCreatePaymentRequest = {
    Uid: randomUUID(),
    KeyId: config.keyId,
    Amount: input.amount,
    FirstName: input.firstName,
    LastName: input.lastName,
    Phone: input.phone,
    Email: input.email,
    ...(address.street ? { Street: address.street } : {}),
    ...(address.city ? { City: address.city } : {}),
    ...(state ? { State: state } : {}),
    ...(address.country ? { Country: address.country } : {}),
    ...(address.postalCode ? { PostalCode: address.postalCode } : {}),
    TransactionId: input.transactionId,
    Custom1: input.orgId,
    ...(input.saveCard ? { mit: true } : {}),
    ...(input.webhookUrl ? { WebhookUrl: input.webhookUrl } : {}),
    ...(input.returnUrl ? { ReturnUrl: input.returnUrl } : {}),
  };
  // Fixed signature order per the Integration Manual / Node.js sample:
  // Uid, KeyId, Amount, FirstName, LastName, Phone, Email, Street, City,
  // State, Country, PostalCode, TransactionId, Custom1. Empty fields are
  // dropped from the signature by computeSignature, so absent address parts
  // leave it identical to the pre-address (sandbox-validated) form.
  // WebhookUrl and ReturnUrl are body-only and never signed.
  const fields: SignatureField[] = [
    ["Uid", request.Uid],
    ["KeyId", request.KeyId],
    ["Amount", request.Amount],
    ["FirstName", request.FirstName],
    ["LastName", request.LastName],
    ["Phone", request.Phone],
    ["Email", request.Email],
    ["Street", request.Street],
    ["City", request.City],
    ["State", request.State],
    ["Country", request.Country],
    ["PostalCode", request.PostalCode],
    ["TransactionId", request.TransactionId],
    ["Custom1", request.Custom1],
  ];
  return await postSigned(
    "/api/v1/payments",
    request as Record<string, unknown>,
    fields,
  );
}

/**
 * Charge a saved card with no customer present (recurring). Returns the payment
 * record whose `statusId === 2` indicates success.
 */
export async function chargeMit(
  input: ChargeMitInput,
): Promise<SkipCashResult<SkipCashPayment>> {
  const config = getSkipCashConfig();
  const request: SkipCashMitRequest = {
    Uid: randomUUID(),
    KeyId: config.keyId,
    Amount: input.amount,
    FirstName: input.firstName,
    LastName: input.lastName,
    Phone: input.phone,
    Email: input.email,
    TransactionId: input.transactionId,
    Custom1: input.orgId,
    TokenId: input.tokenId,
  };
  // MIT signature order per the MIT supplement (Custom1 then TokenId last).
  const fields: SignatureField[] = [
    ["Uid", request.Uid],
    ["KeyId", request.KeyId],
    ["Amount", request.Amount],
    ["FirstName", request.FirstName],
    ["LastName", request.LastName],
    ["Phone", request.Phone],
    ["Email", request.Email],
    ["TransactionId", request.TransactionId],
    ["Custom1", request.Custom1],
    ["TokenId", request.TokenId],
  ];
  return await postSigned(
    "/api/v1/payments/mit",
    request as Record<string, unknown>,
    fields,
  );
}

/**
 * Load a payment by id (GET /api/v1/payments/{id}) — the ultimate source of
 * truth for a payment's status. Per the "Get Transaction Details" doc, the
 * Authorization header is simply the merchant's Client ID (our Key ID) — no
 * signature.
 */
export async function getPayment(
  id: string,
): Promise<SkipCashResult<SkipCashPayment>> {
  const config = getSkipCashConfig();

  let response: Response;
  try {
    const url = `${config.apiUrl}/api/v1/payments/${encodeURIComponent(id)}`
    console.log("skipcash getPayment url", url);
    const headers = new Headers();
    headers.set("Authorization", config.clientId);
    headers.set("Content-Type", "application/json");
    console.log('skipcash getPayment headers', Object.fromEntries(headers.entries()));
    response = await fetch(
      url,
      {
        method: "GET",
        headers: headers,
      },
    );
  } catch (error) {
    console.error("skipcash getPayment error", error);
    return {
      ok: false,
      error: error instanceof Error ? error.message : "network error",
    };
  }

  let json: unknown = null;
  try {
    json = await response.json();
  } catch {
    /* non-JSON */
  }
  if (!response.ok) {
    console.log("skipcash getPayment failed", response.status, json);
    return {
      ok: false,
      error: `SkipCash getPayment failed (${response.status})`,
      status: response.status,
      raw: json,
    };
  }
  const payment = normalizePayment(json);
  if (!payment)
    return {
      ok: false,
      error: "Unrecognized SkipCash getPayment response",
      raw: json,
    };
  return { ok: true, data: payment };
}
