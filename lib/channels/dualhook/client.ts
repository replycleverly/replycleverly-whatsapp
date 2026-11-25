import "server-only";

import { createHmac, timingSafeEqual } from "node:crypto";

import { dualhookApiBase, dualhookApiKey, dualhookLifecycleSecret } from "./config";

/**
 * Thin Dualhook Platform REST client (Bearer-authenticated). Every Dualhook API
 * call the app makes lives HERE so the exact request/response shapes are in one
 * place to verify against the live API.
 *
 * ┌─────────────────────────────────────────────────────────────────────────┐
 * │ ⚠ SHAPES TO VERIFY against dualhook.com/docs before go-live. These were   │
 * │ built from the published docs; confirm exact field names + envelope       │
 * │ (some APIs wrap payloads in `{ data: … }`). The accessor helpers below     │
 * │ read a few likely spellings defensively, but confirm and tighten.         │
 * └─────────────────────────────────────────────────────────────────────────┘
 */

async function dualhookFetch<T>(
  path: string,
  init: RequestInit & { throwOn404?: boolean } = {},
): Promise<T> {
  const key = dualhookApiKey();
  if (!key) throw new Error("Dualhook is not configured (DUALHOOK_API_KEY).");
  const { throwOn404 = true, ...rest } = init;
  const res = await fetch(`${dualhookApiBase()}${path}`, {
    ...rest,
    headers: {
      Authorization: `Bearer ${key}`,
      "Content-Type": "application/json",
      Accept: "application/json",
      ...(rest.headers ?? {}),
    },
    cache: "no-store",
  });
  if (!res.ok) {
    if (res.status === 404 && !throwOn404) return undefined as T;
    const detail = await res.text().catch(() => "");
    throw new Error(`Dualhook ${path} failed (${res.status}): ${detail.slice(0, 300)}`);
  }
  // reveal-secrets returns Cache-Control: no-store; body is still JSON.
  return (await res.json()) as T;
}

/** Unwrap `{ data: X }` or return the object as-is. */
function unwrap<T extends Record<string, unknown>>(raw: T): T {
  const data = (raw as { data?: unknown }).data;
  return data && typeof data === "object" ? (data as T) : raw;
}

function pickString(obj: Record<string, unknown>, ...keys: string[]): string | null {
  for (const k of keys) {
    const v = obj[k];
    if (typeof v === "string" && v.length > 0) return v;
  }
  return null;
}

/* ─────────────────────── Onboarding session ─────────────────────── */

export type CreateOnboardingSessionInput = {
  tenantId: string;
  tenantName?: string;
  webhookOverrideUrl: string;
  webhookVerifyToken: string;
  successRedirectUrl: string;
  failureRedirectUrl: string;
  cancelRedirectUrl: string;
  /** Round-tripped back on the onboarding.completed lifecycle event. */
  metadata?: Record<string, unknown>;
};

export type OnboardingSession = {
  sessionId: string;
  onboardingUrl: string;
};

/**
 * POST /api/v1/onboarding/sessions — create a co-branded Embedded Signup session
 * and get the redirect URL to send the tenant to. Session is valid ~1 hour.
 */
export async function createOnboardingSession(
  input: CreateOnboardingSessionInput,
): Promise<OnboardingSession> {
  const raw = await dualhookFetch<Record<string, unknown>>(
    "/api/v1/onboarding/sessions",
    { method: "POST", body: JSON.stringify(input) },
  );
  const data = unwrap(raw);
  const onboardingUrl = pickString(data, "onboardingUrl", "url", "redirectUrl");
  const sessionId = pickString(data, "sessionId", "id");
  if (!onboardingUrl || !sessionId) {
    throw new Error("Dualhook onboarding session response missing onboardingUrl/sessionId.");
  }
  return { sessionId, onboardingUrl };
}

/* ─────────────────────── Reveal secrets ─────────────────────── */

export type RevealedSecrets = {
  accessToken: string;
  phoneNumberId: string | null;
  graphVersion: string | null;
};

/**
 * POST /api/v1/connections/{id}/reveal-secrets — fetch the tenant's Cloud API
 * access token. Response is Cache-Control: no-store and audited on Dualhook's
 * side. NEVER log the token — write it straight to Vault.
 */
export async function revealSecrets(connectionId: string): Promise<RevealedSecrets> {
  const raw = await dualhookFetch<Record<string, unknown>>(
    `/api/v1/connections/${encodeURIComponent(connectionId)}/reveal-secrets`,
    { method: "POST", body: JSON.stringify({ secretTypes: ["access_token"] }) },
  );
  const data = unwrap(raw);
  const accessToken = pickString(data, "accessToken", "access_token", "token");
  if (!accessToken) {
    throw new Error("Dualhook reveal-secrets response missing access token.");
  }
  return {
    accessToken,
    phoneNumberId: pickString(data, "phoneNumberId", "phone_number_id"),
    graphVersion: pickString(data, "graphVersion", "graph_version"),
  };
}

/* ─────────────────────── Connection lookup / disconnect ─────────────────────── */

export type DualhookConnection = {
  id: string;
  wabaId: string | null;
  phoneNumberId: string | null;
  connectionMode: string | null;
  raw: Record<string, unknown>;
};

/** GET /api/v1/connections/{id}. */
export async function getConnection(
  connectionId: string,
): Promise<DualhookConnection | null> {
  const raw = await dualhookFetch<Record<string, unknown>>(
    `/api/v1/connections/${encodeURIComponent(connectionId)}`,
    { method: "GET", throwOn404: false },
  );
  if (!raw) return null;
  const data = unwrap(raw);
  return {
    id: pickString(data, "id", "connectionId") ?? connectionId,
    wabaId: pickString(data, "wabaId", "waba_id"),
    phoneNumberId: pickString(data, "phoneNumberId", "phone_number_id"),
    connectionMode: pickString(data, "connectionMode", "connection_mode"),
    raw: data,
  };
}

/**
 * Disconnect a connection so Dualhook releases the WABA subscription and stops
 * routing its webhooks. Best-effort — callers must not fail a user-facing
 * disconnect on a Dualhook error. VERIFY the method/path (DELETE vs POST
 * /disconnect) against the live API.
 */
export async function disconnectConnection(connectionId: string): Promise<void> {
  await dualhookFetch(
    `/api/v1/connections/${encodeURIComponent(connectionId)}`,
    { method: "DELETE", throwOn404: false },
  ).catch(() => {});
}

/* ─────────────────────── Lifecycle signature ─────────────────────── */

/**
 * Verify the `X-Dualhook-Signature` on an inbound lifecycle webhook:
 * HMAC-SHA256(DUALHOOK_LIFECYCLE_SECRET, rawBody). Accepts an optional `sha256=`
 * prefix. Constant-time compare; fails closed when the secret is unset.
 */
export function verifyLifecycleSignature(
  rawBody: string,
  signatureHeader: string | null | undefined,
): boolean {
  const secret = dualhookLifecycleSecret();
  if (!secret || !signatureHeader) return false;
  const provided = signatureHeader.trim().replace(/^sha256=/i, "");
  const expected = createHmac("sha256", secret).update(rawBody).digest("hex");
  const a = Buffer.from(expected, "utf8");
  const b = Buffer.from(provided, "utf8");
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}
