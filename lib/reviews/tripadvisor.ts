import "server-only";

/**
 * Tripadvisor Content API client (no SDK). Credentials are per-team: the
 * customer creates a (free) Content API key on the Tripadvisor developer
 * portal and enters it in the connect dialog; it is stored in Supabase Vault
 * on the team's TRIPADVISOR review_sources row.
 *
 * COST & RATE LIMITS (why callers must stay frugal):
 *  - Pay-as-you-grow: 5,000 API calls free per month per key, then ~$0.01
 *    per request (tiered down at volume). The key also carries a hard daily
 *    budget chosen at signup and a 50 QPS ceiling; calls beyond either get
 *    HTTP 429 (daily limits reset at midnight UTC). A 429 therefore means
 *    "budget spent" — retrying is wasted money, so this client never retries.
 *  - The reviews endpoint is a SLIDING WINDOW: it returns at most the 5 most
 *    recent reviews for a location. One call per sync captures everything
 *    available; history accumulates locally across syncs.
 *
 * Replying: the Content API is read-only — Tripadvisor has no public reply
 * API (owner responses are posted in the Management Center). Replies are
 * saved locally via PushReplyResult.fallbackLocal.
 *
 * API used:
 *  - reviews: GET /api/v1/location/{locationId}/reviews  (key as query param)
 */

const API_BASE = "https://api.content.tripadvisor.com/api/v1";
/** The endpoint never returns more than the 5 most recent reviews. */
const REVIEW_WINDOW = 5;

/**
 * Normalize the user-entered "Tripadvisor location ID or URL" to the numeric
 * location id the Content API is keyed on: a plain number, or the `-d<id>-`
 * segment of a tripadvisor.com listing URL
 * (e.g. .../Hotel_Review-g60763-d93589-Reviews-...).
 */
export function parseTripadvisorLocationRef(ref: string): string | null {
  const trimmed = ref.trim();
  if (!trimmed) return null;
  if (/^\d+$/.test(trimmed)) return trimmed;
  const urlMatch = trimmed.match(/tripadvisor\.[a-z.]+\/[^\s]*-d(\d+)/i);
  return urlMatch ? urlMatch[1] : null;
}

/** Normalized Tripadvisor review, shaped like the other providers' for the sync. */
export type TripadvisorReview = {
  /** Provider-unique id, used as reviews.external_id. */
  reviewId: string;
  authorName: string | null;
  /** Native 1–5 bubble rating. */
  rating: number | null;
  title: string | null;
  body: string | null;
  /** Link to the review on Tripadvisor. */
  url: string | null;
  reviewedAt: Date | null;
};

type RawTripadvisorReview = {
  id?: number | string;
  rating?: number;
  title?: string;
  text?: string;
  url?: string;
  published_date?: string;
  user?: { username?: string };
};

function parseDate(value: string | undefined): Date | null {
  if (!value) return null;
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? null : d;
}

function normalizeReview(raw: RawTripadvisorReview): TripadvisorReview | null {
  const id = raw.id === undefined || raw.id === null ? "" : String(raw.id);
  if (!id) return null;
  return {
    reviewId: id,
    authorName: raw.user?.username?.trim() || null,
    rating:
      typeof raw.rating === "number" && raw.rating >= 1 && raw.rating <= 5
        ? Math.round(raw.rating)
        : null,
    title: raw.title?.trim() || null,
    body: raw.text?.trim() || null,
    url: raw.url ?? null,
    reviewedAt: parseDate(raw.published_date),
  };
}

/**
 * Fetch the current review window for a location — exactly one billed API
 * call. A 429 means the key's daily budget is exhausted (it resets at
 * midnight UTC); it fails with a clear message instead of retrying.
 */
export async function listTripadvisorReviews(
  apiKey: string,
  locationId: string,
): Promise<TripadvisorReview[]> {
  const params = new URLSearchParams({
    key: apiKey,
    language: "en",
    limit: String(REVIEW_WINDOW),
  });
  const res = await fetch(
    `${API_BASE}/location/${encodeURIComponent(locationId)}/reviews?${params}`,
    { headers: { accept: "application/json" } },
  );
  if (res.status === 429) {
    throw new Error(
      "Tripadvisor daily API budget reached — the sync will pick up again after it resets (midnight UTC).",
    );
  }
  if (!res.ok) {
    const body = await res.text().catch(() => "");
    throw new Error(
      `Tripadvisor Content API ${res.status}: ${body.slice(0, 300)}`,
    );
  }
  const data = (await res.json()) as { data?: RawTripadvisorReview[] };
  const out: TripadvisorReview[] = [];
  for (const raw of data.data ?? []) {
    const review = normalizeReview(raw);
    if (review) out.push(review);
  }
  return out;
}
