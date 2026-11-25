import "server-only";

/**
 * Trustpilot Business API client (no SDK). Unlike Google (app-level OAuth
 * client in env), Trustpilot credentials are per-team: the customer creates an
 * API application in their Trustpilot Business account and enters the API
 * key + secret in the connect dialog; both are stored in Supabase Vault on
 * the team's TRUSTPILOT review_sources row.
 *
 * Auth: OAuth2 client_credentials grant (API key + secret via Basic auth)
 * issues a business-user access token (~100h). Tokens are minted per
 * sync/reply run — never persisted.
 *
 * APIs used:
 *  - token:    /v1/oauth/oauth-business-users-for-applications/accesstoken
 *  - find:     /v1/business-units/find  (public, apikey header)
 *  - reviews:  /v1/private/business-units/{id}/reviews  (list)
 *  - reply:    /v1/private/reviews/{id}/reply  (POST company reply)
 */

const API_BASE = "https://api.trustpilot.com/v1";
const TOKEN_URI = `${API_BASE}/oauth/oauth-business-users-for-applications/accesstoken`;

/**
 * Normalize the user-entered "Trustpilot business URL or ID" into either a
 * business unit id (24-char hex) or the identifying domain Trustpilot knows
 * the business by (e.g. "yourbrand.com" from
 * "https://www.trustpilot.com/review/yourbrand.com").
 */
export function parseTrustpilotRef(
  ref: string,
): { unitId: string } | { domain: string } | null {
  const trimmed = ref.trim();
  if (!trimmed) return null;
  if (/^[0-9a-f]{24}$/i.test(trimmed)) return { unitId: trimmed };

  const withoutProtocol = trimmed.replace(/^https?:\/\//i, "");
  const reviewMatch = withoutProtocol.match(
    /trustpilot\.[a-z.]+\/review\/([^/?#]+)/i,
  );
  const domain = (reviewMatch ? reviewMatch[1] : withoutProtocol.split(/[/?#]/)[0])
    .replace(/^www\./i, "")
    .trim();
  return domain ? { domain } : null;
}

/** Mint a business-user access token via the client_credentials grant. */
export async function getTrustpilotAccessToken(
  apiKey: string,
  apiSecret: string,
): Promise<string> {
  const res = await fetch(TOKEN_URI, {
    method: "POST",
    headers: {
      Authorization: `Basic ${Buffer.from(`${apiKey}:${apiSecret}`).toString("base64")}`,
      "Content-Type": "application/x-www-form-urlencoded",
    },
    body: new URLSearchParams({ grant_type: "client_credentials" }).toString(),
  });
  const json = (await res.json().catch(() => ({}))) as {
    access_token?: string;
    error?: string;
  };
  if (!res.ok || !json.access_token) {
    throw new Error(
      `Trustpilot token request failed (${res.status}): ${json.error ?? "no access token"}`,
    );
  }
  return json.access_token;
}

async function trustpilotGet<T>(
  url: string,
  auth: { apikey: string } | { bearer: string },
): Promise<T> {
  const res = await fetch(url, {
    headers:
      "apikey" in auth
        ? { apikey: auth.apikey }
        : { Authorization: `Bearer ${auth.bearer}` },
  });
  if (!res.ok) {
    const body = await res.text().catch(() => "");
    throw new Error(
      `Trustpilot API ${res.status} for ${url}: ${body.slice(0, 300)}`,
    );
  }
  return (await res.json()) as T;
}

/** Resolve a business domain to its Trustpilot business unit id. */
export async function findTrustpilotBusinessUnitId(
  apiKey: string,
  domain: string,
): Promise<string | null> {
  try {
    const unit = await trustpilotGet<{ id?: string }>(
      `${API_BASE}/business-units/find?${new URLSearchParams({ name: domain })}`,
      { apikey: apiKey },
    );
    if (unit.id) return unit.id;
  } catch {
    /* fall through to search — find 404s when the name isn't exact */
  }

  const { businessUnits } = await trustpilotGet<{
    businessUnits?: Array<{ id?: string; identifyingName?: string }>;
  }>(
    `${API_BASE}/business-units/search?${new URLSearchParams({ query: domain })}`,
    { apikey: apiKey },
  );
  const exact = businessUnits?.find(
    (u) => u.identifyingName?.toLowerCase() === domain.toLowerCase(),
  );
  return exact?.id ?? businessUnits?.[0]?.id ?? null;
}

/* ── Reviews ──────────────────────────────────────────────────────────── */

/** Normalized Trustpilot review, shaped like GoogleReview for the sync. */
export type TrustpilotReview = {
  /** Provider-unique id, used as reviews.external_id and for replies. */
  reviewId: string;
  authorName: string | null;
  rating: number | null;
  body: string | null;
  reviewedAt: Date | null;
  updatedAt: Date | null;
  /** Company reply already live on Trustpilot, if any. */
  reply: { comment: string; updatedAt: Date | null } | null;
};

type RawTrustpilotReview = {
  id?: string;
  stars?: number;
  title?: string;
  text?: string;
  createdAt?: string;
  updatedAt?: string;
  consumer?: { displayName?: string };
  companyReply?: { message?: string; text?: string; createdAt?: string };
};

function parseDate(value: string | undefined): Date | null {
  if (!value) return null;
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? null : d;
}

function normalizeReview(raw: RawTrustpilotReview): TrustpilotReview | null {
  if (!raw.id) return null;
  const title = raw.title?.trim();
  const text = raw.text?.trim();
  const replyText = raw.companyReply?.message ?? raw.companyReply?.text;
  return {
    reviewId: raw.id,
    authorName: raw.consumer?.displayName?.trim() || null,
    rating:
      typeof raw.stars === "number" && raw.stars >= 1 && raw.stars <= 5
        ? raw.stars
        : null,
    body: title && text ? `${title}\n\n${text}` : text || title || null,
    reviewedAt: parseDate(raw.createdAt),
    updatedAt: parseDate(raw.updatedAt),
    reply: replyText?.trim()
      ? {
          comment: replyText.trim(),
          updatedAt: parseDate(raw.companyReply?.createdAt),
        }
      : null,
  };
}

/** Page through every review for a business unit, newest first. */
export async function listTrustpilotReviews(
  accessToken: string,
  businessUnitId: string,
  maxPages = 20,
): Promise<TrustpilotReview[]> {
  const out: TrustpilotReview[] = [];
  const perPage = 100;
  for (let page = 1; page <= maxPages; page++) {
    const params = new URLSearchParams({
      page: String(page),
      perPage: String(perPage),
      orderBy: "createdat.desc",
    });
    const data = await trustpilotGet<{ reviews?: RawTrustpilotReview[] }>(
      `${API_BASE}/private/business-units/${businessUnitId}/reviews?${params}`,
      { bearer: accessToken },
    );
    const batch = data.reviews ?? [];
    for (const raw of batch) {
      const review = normalizeReview(raw);
      if (review) out.push(review);
    }
    if (batch.length < perPage) break;
  }
  return out;
}

/** Publish (or overwrite) the company reply on a Trustpilot review. */
export async function replyToTrustpilotReview(
  accessToken: string,
  reviewId: string,
  message: string,
  authorBusinessUserId?: string,
): Promise<void> {
  const res = await fetch(`${API_BASE}/private/reviews/${reviewId}/reply`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${accessToken}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      message,
      ...(authorBusinessUserId ? { authorBusinessUserId } : {}),
    }),
  });
  if (!res.ok) {
    const body = await res.text().catch(() => "");
    throw new Error(
      `Trustpilot reply failed (${res.status}): ${body.slice(0, 300)}`,
    );
  }
}
