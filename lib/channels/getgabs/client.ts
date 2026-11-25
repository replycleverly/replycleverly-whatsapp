import "server-only";

import {
  getgabsApiBase,
  getgabsPartnerSlug,
  getgabsPartnerToken,
  getgabsSignupSecret,
} from "./config";

/**
 * Thin GetGabs Platform REST client. Every GetGabs call the app makes lives
 * HERE so the request/response shapes stay verifiable against one place —
 * GETGABS-API-REFERENCE.md is the transcription they were built from.
 *
 * Two auth layers, deliberately not mixed:
 *   * signup / merge  — PARTNER credentials (X-Signup-Getgabs + Bearer). These
 *     identify ReplyCleverly, never a customer.
 *   * /partners/login — a customer's own 64-char platformToken in the body, no
 *     partner headers.
 *
 * Response envelopes are read defensively: the partner docs page and the
 * Postman collection disagree about /partners/login (`sessionToken` + `userId`
 * vs `access_token` + `expires_in`), and the signup endpoints return `authToken`
 * at the root on one path and under `data` on another. Every accessor below
 * takes the first spelling that is present rather than assuming one.
 */

/**
 * Anything GetGabs answered with that we could not use.
 *
 * `customerFacing` separates the two kinds: GetGabs' OWN rejection text ("this
 * email is already registered", "invalid token") is worth showing the person
 * who triggered it, while a transport/parse failure ("failed (502): <html>") is
 * ours to log and theirs to see only as "try again". Callers must not show a
 * message with this false — see `fail()` in ./actions.
 */
export class GetgabsError extends Error {
  constructor(
    message: string,
    readonly status: number | null = null,
    readonly customerFacing = false,
  ) {
    super(message);
    this.name = "GetgabsError";
  }
}

type Json = Record<string, unknown>;

/** Unwrap `{ data: X }` / `{ result: X }` or return the object as-is. */
function unwrap(raw: Json): Json {
  for (const key of ["data", "result"]) {
    const inner = raw[key];
    if (inner && typeof inner === "object" && !Array.isArray(inner)) {
      return inner as Json;
    }
  }
  return raw;
}

/** First non-empty string among `keys`, looked up at the root AND under data. */
function pick(raw: Json, ...keys: string[]): string | null {
  const inner = unwrap(raw);
  for (const key of keys) {
    for (const source of [raw, inner]) {
      const value = source[key];
      if (typeof value === "string" && value.length > 0) return value;
      if (typeof value === "number") return String(value);
    }
  }
  return null;
}

/** GetGabs sends booleans as true/false, "true"/"false", and 1/0. */
function pickBool(raw: Json, ...keys: string[]): boolean {
  const inner = unwrap(raw);
  for (const key of keys) {
    for (const source of [raw, inner]) {
      const value = source[key];
      if (typeof value === "boolean") return value;
      if (typeof value === "number") return value === 1;
      if (typeof value === "string") {
        if (/^(true|1|yes)$/i.test(value)) return true;
        if (/^(false|0|no)$/i.test(value)) return false;
      }
    }
  }
  return false;
}

async function readJson(res: Response, path: string): Promise<Json> {
  const text = await res.text().catch(() => "");
  if (!res.ok) {
    throw new GetgabsError(
      `GetGabs ${path} failed (${res.status}): ${text.slice(0, 300)}`,
      res.status,
    );
  }
  try {
    const parsed: unknown = JSON.parse(text);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      return parsed as Json;
    }
  } catch {
    // fall through
  }
  throw new GetgabsError(
    `GetGabs ${path} returned a non-JSON body: ${text.slice(0, 200)}`,
    res.status,
  );
}

/**
 * A GetGabs `{ status: false, message }` body arrives with HTTP 200, so an ok
 * response still has to be inspected before it is believed.
 */
function assertOk(raw: Json, path: string): Json {
  const status = raw.status ?? unwrap(raw).status;
  const failed =
    status === false || status === "false" || status === 0 || status === "0";
  if (failed) {
    throw new GetgabsError(
      pick(raw, "message", "error") ?? `GetGabs ${path} rejected the request.`,
      null,
      true,
    );
  }
  return raw;
}

/* ─────────────────────── Signup / merge (partner-authenticated) ─────────────────────── */

function partnerHeaders(): Record<string, string> {
  const signupSecret = getgabsSignupSecret();
  const partnerToken = getgabsPartnerToken();
  if (!signupSecret || !partnerToken) {
    throw new GetgabsError(
      "GetGabs is not configured (GETGABS_KEY / GETGABS_TOKEN).",
    );
  }
  return {
    "X-Signup-Getgabs": signupSecret,
    Authorization: `Bearer ${partnerToken}`,
    "Content-Type": "application/json",
    Accept: "application/json",
  };
}

async function partnerPost(path: string, body: Json): Promise<Json> {
  const res = await fetch(`${getgabsApiBase()}${path}`, {
    method: "POST",
    headers: partnerHeaders(),
    body: JSON.stringify(body),
    cache: "no-store",
  });
  return assertOk(await readJson(res, path), path);
}

/** What both signup paths hand back: a platformToken plus the verification gate. */
export type GetgabsLinkResult = {
  /** The customer's 64-char platformToken. Vault-only — never send to a client. */
  platformToken: string;
  /**
   * True when GetGabs emailed the account owner a verification link. Until they
   * click it, /partners/login issues no session and the iframe cannot load.
   */
  emailVerificationNeeded: boolean;
  /** Set on merge when this partner was already linked and verified. */
  alreadyMerged: boolean;
  message: string | null;
};

function toLinkResult(raw: Json, path: string): GetgabsLinkResult {
  const platformToken = pick(raw, "authToken", "platformToken", "token");
  if (!platformToken) {
    throw new GetgabsError(`GetGabs ${path} returned no authToken.`);
  }
  return {
    platformToken,
    emailVerificationNeeded: pickBool(
      raw,
      "emailVerificationNeeded",
      "email_verification_needed",
    ),
    alreadyMerged: pickBool(raw, "alreadyMerged", "already_merged"),
    message: pick(raw, "message"),
  };
}

/**
 * Case 1 — link a customer who ALREADY has a GetGabs account, by the
 * platformToken they copied from GetGabs → Settings → Developer Tools.
 * GetGabs emails them a verification link unless this partner is already
 * merged and verified.
 */
export async function mergeByToken(
  platformToken: string,
): Promise<GetgabsLinkResult> {
  const path = `/services/signuptogetgabs/merge-by-token/platform/${getgabsPartnerSlug()}`;
  return toLinkResult(await partnerPost(path, { platformToken }), path);
}

export type CreateGetgabsUserInput = {
  name: string;
  username: string;
  email: string;
  /** National number, digits only — the country code is a separate field. Optional. */
  phone?: string;
  countrycode?: string;
};

/**
 * Case 2 — create a brand-new GetGabs account under our partner. GetGabs
 * auto-detects an email that is already registered natively and attaches that
 * account instead, in which case the result carries emailVerificationNeeded.
 */
export async function createUser(
  input: CreateGetgabsUserInput,
): Promise<GetgabsLinkResult> {
  const path = `/services/signuptogetgabs/platform/${getgabsPartnerSlug()}`;
  return toLinkResult(
    await partnerPost(path, { ...input, role: "admin", actionType: "create" }),
    path,
  );
}

/* ─────────────────────── Session (customer-authenticated) ─────────────────────── */

export type GetgabsSession = {
  /** Goes on the iframe URL as ?token= — short-lived, mint one per frame load. */
  sessionToken: string;
  userId: string | null;
  /** Seconds, when GetGabs reports it. */
  expiresIn: number | null;
};

/**
 * Exchange a customer's platformToken for a browser session. Rate-limited by
 * GetGabs to 10 requests/minute per IP, which is per-DEPLOYMENT here since the
 * call is server-side — see the throttle note in lib/channels/getgabs/actions.ts.
 *
 * Fails while the customer still has an unclicked verification email; that is
 * the expected state right after linking, not a bug.
 */
export async function partnerLogin(
  platformToken: string,
): Promise<GetgabsSession> {
  const path = "/partners/login";
  const res = await fetch(`${getgabsApiBase()}${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "application/json" },
    body: JSON.stringify({ UserToken: platformToken }),
    cache: "no-store",
  });
  const raw = assertOk(await readJson(res, path), path);
  const sessionToken = pick(raw, "sessionToken", "access_token", "accessToken");
  if (!sessionToken) {
    throw new GetgabsError("GetGabs /partners/login returned no session token.");
  }
  const expires = pick(raw, "expires_in", "expiresIn");
  const parsedExpires = expires ? Number.parseInt(expires, 10) : Number.NaN;
  return {
    sessionToken,
    userId: pick(raw, "userId", "user_id", "id"),
    expiresIn: Number.isFinite(parsedExpires) ? parsedExpires : null,
  };
}

/* ─────────────────────── Account-authenticated (platformToken / API key) ─────────────────────── */

async function accountPost(path: string, body: Json): Promise<Json> {
  const res = await fetch(`${getgabsApiBase()}${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "application/json" },
    body: JSON.stringify(body),
    cache: "no-store",
  });
  return assertOk(await readJson(res, path), path);
}

/**
 * Mint a named API key for the account. The key is shown once and there is no
 * way to fetch it again, so the caller must persist it before doing anything
 * else. `adminauthToken` is the platformToken (or an existing key — both
 * resolve to the same owner).
 */
export async function createApiKey(
  adminAuthToken: string,
  name: string,
): Promise<string> {
  const raw = await accountPost("/partners/api/developers/apiKey/create", {
    adminauthToken: adminAuthToken,
    name,
  });
  const key = pick(raw, "key", "api_key", "apiKey");
  if (!key) throw new GetgabsError("GetGabs returned no API key.");
  return key;
}

/**
 * Point the account's inbound-message callback at `webhookUrl` (HTTPS, max
 * 2048 chars; overwrites the previous URL). A 404 means the owner has not
 * finished WABA onboarding (GetGabsError.status === 404).
 */
export async function saveWebhookUrl(
  adminAuthToken: string,
  webhookUrl: string,
): Promise<void> {
  await accountPost("/partners/api/webhook/url/save", {
    adminauthToken: adminAuthToken,
    webhook_url: webhookUrl,
  });
}
