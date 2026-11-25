import "server-only";

import crypto from "node:crypto";

import { webhookUrlProblem } from "./external-api-validation";

/** How long a receiver gets to answer before the attempt counts as failed. */
export const WEBHOOK_TIMEOUT_MS = 10_000;

/**
 * The one place the Next.js app signs and sends a webhook, shared by the queued
 * fallback (delivery.ts) and the Test button. The queue consumer
 * (workers/rc-webhook-consumer/src/index.ts) is a separate deployable and keeps
 * its own copy of this contract — keep the two in sync.
 *
 * Contract with receivers:
 *  - `X-RC-Signature`  hex HMAC-SHA256 of the raw body, keyed with the endpoint's
 *    secret. The body is signed as-is, so retries sign identical bytes.
 *  - `X-RC-Event`      the event name.
 *  - `X-RC-Event-Id`   stable per event across every retry and replay; receivers
 *    de-duplicate on it (delivery is at-least-once). Also `id` in the body.
 *  - `X-RC-Attempt`    1 for the first try, counting up on retries.
 *  - Freshness is `sentAt` in the signed body, fixed when the event happened.
 *    Retries can arrive up to ~1h later, so reject anything older than that.
 */
export type SignedSendInput = {
  url: string;
  secret: string;
  /** Pre-serialized JSON — signed exactly as given. */
  body: string;
  event: string;
  eventId: string | null;
  attempt: number;
};

export type SignedSendResult = {
  /** HTTP status from the endpoint; 0 = refused, network failure or timeout. */
  status: number;
  /** Why status is 0, when we know. Never includes a response body. */
  error?: "url_not_allowed" | "timeout" | "network";
};

export function signWebhookBody(secret: string, body: string): string {
  return crypto.createHmac("sha256", secret).update(body).digest("hex");
}

/**
 * Sign and POST once. Never throws. Redirects are NOT followed: a public host
 * that 302s to an internal address would otherwise walk straight past the URL
 * check, so a 3xx comes back as its own (non-2xx) status.
 */
export async function sendSignedWebhook(
  input: SignedSendInput,
): Promise<SignedSendResult> {
  if (webhookUrlProblem(input.url)) {
    return { status: 0, error: "url_not_allowed" };
  }
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    "X-RC-Signature": signWebhookBody(input.secret, input.body),
    "X-RC-Event": input.event,
    "X-RC-Attempt": String(input.attempt),
  };
  if (input.eventId) headers["X-RC-Event-Id"] = input.eventId;

  try {
    const res = await fetch(input.url, {
      method: "POST",
      headers,
      body: input.body,
      redirect: "manual",
      signal: AbortSignal.timeout(WEBHOOK_TIMEOUT_MS),
    });
    return { status: res.status };
  } catch (error) {
    const timedOut = error instanceof Error && error.name === "TimeoutError";
    return { status: 0, error: timedOut ? "timeout" : "network" };
  }
}
