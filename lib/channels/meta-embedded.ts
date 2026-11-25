import "server-only";

import { randomInt } from "node:crypto";

import { metaGraphVersion } from "./meta-oauth";
import { WABA_ID_PATTERN } from "./whatsapp-subscribe";

/**
 * Meta WhatsApp Embedded Signup (Tech Provider) — the Graph side.
 *
 * The browser runs Meta's popup and hands us three things: the one-time `code`
 * and the `waba_id` / `phone_number_id` the customer picked. Everything below
 * runs on the server with OUR app credentials, so the customer's access token
 * (a business-integration system user token, long-lived, no refresh) never
 * reaches the browser. See lib/channels/EMBEDDED-SIGNUP-PLAN.md.
 *
 * Env:
 *   META_APP_ID                         App id of OUR Tech-Provider Meta app.
 *   META_APP_SECRET                     Its App Secret (same value the chat
 *                                       worker verifies webhook signatures with).
 *   META_EMBEDDED_SIGNUP_CONFIG_ID      The Facebook Login for Business
 *                                       configuration id the popup needs.
 *
 * Whether the popup is offered is `integration_providers.auth_mode`; the server
 * actions still guard on these keys.
 */

const GRAPH_TIMEOUT_MS = 15_000;

/** Phone number ids are numeric strings; they end up in a Graph URL. */
export const PHONE_NUMBER_ID_PATTERN = /^\d{5,32}$/;

export function metaAppId(): string | null {
  return process.env.META_APP_ID?.trim() || null;
}

function metaAppSecret(): string | null {
  return process.env.META_APP_SECRET?.trim() || null;
}

export function metaEmbeddedConfigId(): string | null {
  return process.env.META_EMBEDDED_SIGNUP_CONFIG_ID?.trim() || null;
}

/** True when the popup can run and the code can be exchanged. */
export function isMetaEmbeddedConfigured(): boolean {
  return Boolean(metaAppId() && metaAppSecret() && metaEmbeddedConfigId());
}

/** An error whose message is safe to show the customer. */
export class MetaEmbeddedError extends Error {}

type GraphError = { error?: { code?: number; message?: string; error_subcode?: number } };

async function graph<T>(
  path: string,
  init: { method?: "GET" | "POST" | "DELETE"; token?: string; body?: unknown } = {},
  query?: Record<string, string>,
): Promise<T> {
  const qs = query ? `?${new URLSearchParams(query).toString()}` : "";
  let res: Response;
  try {
    res = await fetch(`https://graph.facebook.com/${metaGraphVersion()}/${path}${qs}`, {
      method: init.method ?? "GET",
      headers: {
        ...(init.token ? { Authorization: `Bearer ${init.token}` } : {}),
        ...(init.body ? { "Content-Type": "application/json" } : {}),
      },
      body: init.body ? JSON.stringify(init.body) : undefined,
      cache: "no-store",
      signal: AbortSignal.timeout(GRAPH_TIMEOUT_MS),
    });
  } catch {
    throw new MetaEmbeddedError("Couldn't reach Meta. Please try again.");
  }
  const json = (await res.json().catch(() => null)) as (T & GraphError) | null;
  if (!res.ok || !json || json.error) {
    const code = json?.error?.code;
    console.error("[meta-embedded] graph call failed", {
      path: path.replace(/\d{5,}/g, "<id>"),
      status: res.status,
      code,
      subcode: json?.error?.error_subcode,
      message: json?.error?.message?.slice(0, 300),
    });
    throw new MetaEmbeddedError(friendlyGraphError(code, json?.error?.message));
  }
  return json;
}

function friendlyGraphError(code: number | undefined, message: string | undefined): string {
  // 100 on the code exchange: expired/used code. 190: bad token.
  if (code === 100 && /code/i.test(message ?? "")) {
    return "The Meta signup expired before it finished. Please start again.";
  }
  if (code === 190) return "Meta rejected the signup. Please start again.";
  if (code === 10 || code === 200 || code === 100) {
    return "We couldn't access that WhatsApp Business Account. Start again and allow every permission Meta asks for.";
  }
  return `Meta couldn't finish the setup${message ? ` (${message.slice(0, 160)})` : ""}. Please try again.`;
}

/** Step 1 — exchange the popup's one-time code for the customer's access token. */
export async function exchangeEmbeddedSignupCode(code: string): Promise<string> {
  const appId = metaAppId();
  const appSecret = metaAppSecret();
  if (!appId || !appSecret) {
    throw new MetaEmbeddedError("WhatsApp setup isn't available right now. Please contact support.");
  }
  const json = await graph<{ access_token?: string }>("oauth/access_token", {}, {
    client_id: appId,
    client_secret: appSecret,
    code,
  });
  if (!json.access_token) {
    throw new MetaEmbeddedError("Meta didn't return an access token. Please start again.");
  }
  return json.access_token;
}

export type WabaPhoneNumber = {
  id: string;
  displayPhoneNumber: string | null;
  verifiedName: string | null;
};

/**
 * Step 2 — read the WABA's numbers with the customer's token. This is also the
 * ownership check: the ids arrive from the browser's postMessage and are not
 * trusted, but a token only lists numbers on a WABA it was granted.
 */
export async function listWabaPhoneNumbers(
  wabaId: string,
  token: string,
): Promise<WabaPhoneNumber[]> {
  if (!WABA_ID_PATTERN.test(wabaId)) {
    throw new MetaEmbeddedError("Meta returned an unexpected account id. Please start again.");
  }
  const json = await graph<{
    data?: { id?: string; display_phone_number?: string; verified_name?: string }[];
  }>(`${wabaId}/phone_numbers`, { token }, {
    fields: "id,display_phone_number,verified_name",
    limit: "100",
  });
  return (json.data ?? [])
    .filter((n): n is { id: string; display_phone_number?: string; verified_name?: string } =>
      typeof n.id === "string",
    )
    .map((n) => ({
      id: n.id,
      displayPhoneNumber: n.display_phone_number ?? null,
      verifiedName: n.verified_name ?? null,
    }));
}

/** Step 3 — subscribe OUR app to the customer's WABA so its messages reach our webhook. */
export async function subscribeAppToWaba(wabaId: string, token: string): Promise<void> {
  await graph<{ success?: boolean }>(`${wabaId}/subscribed_apps`, { method: "POST", token });
}

/** Stop webhook delivery for a WABA that is being disconnected. Best-effort by callers. */
export async function unsubscribeAppFromWaba(wabaId: string, token: string): Promise<void> {
  await graph<{ success?: boolean }>(`${wabaId}/subscribed_apps`, { method: "DELETE", token });
}

/** A fresh 6-digit two-step-verification PIN. Kept in Vault; needed to re-register the number. */
export function generateTwoStepPin(): string {
  return String(randomInt(0, 1_000_000)).padStart(6, "0");
}

/** Step 4 — register the number with the Cloud API so it can send and receive. */
export async function registerPhoneNumber(
  phoneNumberId: string,
  token: string,
  pin: string,
): Promise<void> {
  if (!PHONE_NUMBER_ID_PATTERN.test(phoneNumberId)) {
    throw new MetaEmbeddedError("Meta returned an unexpected number id. Please start again.");
  }
  await graph<{ success?: boolean }>(`${phoneNumberId}/register`, {
    method: "POST",
    token,
    body: { messaging_product: "whatsapp", pin },
  });
}
