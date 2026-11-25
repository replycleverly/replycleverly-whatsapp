import "server-only";

import { getWorkerHttpBaseUrl } from "@/lib/conversations/do-messages";

/**
 * Client for the chat worker's `/external-api/test` endpoint.
 *
 * Test requests deliberately run in the worker, not here: it is the same
 * executor, URL guard, header rules and Vault credential path a live chat
 * uses, so a passing test means the live call is built identically — and the
 * dashboard server never makes an outbound request to a URL a tenant typed.
 * Server-to-server, authenticated with the platform RC_API_KEY.
 */

const RC_API_KEY_HEADER = "X-RC-API-KEY";

export type ExternalApiTestResult = {
  ok: boolean;
  /** success | empty | not_found | validation_error | auth_error | conflict |
   *  rate_limited | provider_error | unexpected_format | redirect_blocked |
   *  timeout | network_error | too_large | blocked | invalid_input */
  outcome: string;
  httpStatus: number | null;
  durationMs: number | null;
  request: string | null;
  preview: string | null;
  message: string | null;
  missing: string[];
  invalid: { name: string; reason: string }[];
};

export async function runExternalApiTest(input: {
  teamId: string;
  operationId?: string;
  connectionId?: string;
  inputs?: Record<string, string>;
}): Promise<
  { ok: true; result: ExternalApiTestResult } | { ok: false; error: string }
> {
  const baseUrl = getWorkerHttpBaseUrl();
  const apiKey = process.env.RC_API_KEY?.trim();
  if (!baseUrl || !apiKey) {
    return { ok: false, error: "Testing is not available right now." };
  }
  try {
    const response = await fetch(`${baseUrl}/external-api/test`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        [RC_API_KEY_HEADER]: apiKey,
      },
      body: JSON.stringify(input),
      cache: "no-store",
      // The worker caps the call itself at 20s; leave room for the round trip.
      signal: AbortSignal.timeout(30_000),
    });
    if (response.status === 404) {
      return {
        ok: false,
        error: "That connection or operation no longer exists.",
      };
    }
    if (!response.ok) {
      console.error("[external-api-test] worker responded", response.status);
      return { ok: false, error: "The test could not be run. Try again." };
    }
    return {
      ok: true,
      result: (await response.json()) as ExternalApiTestResult,
    };
  } catch (error) {
    console.error("[external-api-test] request failed", error);
    return { ok: false, error: "The test could not be run. Try again." };
  }
}
