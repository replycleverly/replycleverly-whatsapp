import "server-only";

import crypto from "node:crypto";

/**
 * SkipCash Authorization signature.
 *
 * Per the Integration Manual, the signature is computed by combining the
 * request fields as `Key=Value`, comma-separated, IN A FIXED ORDER, then
 * base64(HMAC-SHA256(combined, keySecret)). Empty fields are omitted — the
 * manual states "combine all not empty request fields". The result is sent
 * verbatim in the `Authorization` header.
 *
 * Order is significant: pass fields in the exact sequence SkipCash documents
 * for the endpoint (createPayment vs MIT differ) — do not sort.
 */

export type SignatureField = [
  key: string,
  value: string | number | null | undefined,
];

function isPresent(value: string | number | null | undefined): boolean {
  return value !== null && value !== undefined && String(value).length > 0;
}

/** Build the `Key=Value,Key=Value` string from ordered, non-empty fields. */
export function buildSignatureData(fields: SignatureField[]): string {
  const data = fields
    .filter(([, value]) => isPresent(value))
    .map(([key, value]) => `${key}=${value}`)
    .join(",");
  console.log("skipcash buildSignatureData", data);
  return data;
}

/** Compute the base64 HMAC-SHA256 Authorization value for a set of fields. */
export function computeSignature(
  fields: SignatureField[],
  secret: string,
): string {
  return crypto
    .createHmac("sha256", secret)
    .update(buildSignatureData(fields), "utf8")
    .digest("base64");
}

/**
 * Constant-time verification of an inbound signature (used for the webhook,
 * keyed with the Webhook Key). Recomputes over the same ordered fields and
 * compares without early exit.
 */
export function verifySignature(
  fields: SignatureField[],
  secret: string,
  provided: string | null | undefined,
): boolean {
  if (!provided) return false;
  const expected = computeSignature(fields, secret);
  const a = Buffer.from(expected);
  const b = Buffer.from(provided);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}
