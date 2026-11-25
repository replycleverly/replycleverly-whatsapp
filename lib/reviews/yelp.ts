import "server-only";

/**
 * Yelp API clients (no SDK). Two separate Yelp products are involved:
 *
 * Reading reviews — Yelp Fusion (Places) API:
 *  - GET https://api.yelp.com/v3/businesses/{id_or_alias}/reviews
 *  - Auth: the team's Fusion API key as a Bearer token (per-team, from the
 *    connect dialog, stored in Supabase Vault).
 *  - RECURRING COST: Fusion is usage-billed (roughly $8–15 per 1,000 calls
 *    depending on plan) with a per-plan daily quota; the reviews endpoint
 *    needs the Enhanced/Premium tier. Callers must keep call volume low —
 *    the sync makes exactly one request and runs on a long staleness window.
 *  - The endpoint returns short review EXCERPTS (~160 chars, at most 3–7
 *    depending on plan), not full text. We store the excerpt plus the
 *    review URL so staff can open the full review on Yelp.
 *
 * Replying — Respond to Reviews (R2R) partner API:
 *  - POST https://partner-api.yelp.com/reviews/v1/{review_id}
 *  - Auth: a Yelp partner business-user OAuth access token (optional
 *    credential; access is disabled by default and granted to Yelp
 *    partners/enterprise customers only).
 *  - Rate limit: 20 responses per location per day, enforced by Yelp.
 *  Teams without partner access keep replies local and paste them into
 *  Yelp for Business manually.
 */

const FUSION_BASE = "https://api.yelp.com/v3";
const R2R_BASE = "https://partner-api.yelp.com/reviews/v1";

/**
 * Normalize the user-entered "Yelp business ID or URL" to the id/alias the
 * Fusion API is keyed on: the alias from a yelp.com/biz/<alias> URL, or the
 * entered value itself (22-char business id or plain alias).
 */
export function parseYelpBusinessRef(ref: string): string | null {
  const trimmed = ref.trim();
  if (!trimmed) return null;
  const bizMatch = trimmed
    .replace(/^https?:\/\//i, "")
    .match(/yelp\.[a-z.]+\/biz\/([^/?#]+)/i);
  return bizMatch ? decodeURIComponent(bizMatch[1]) : trimmed;
}

/** Normalized Yelp review, shaped like the other providers' for the sync. */
export type YelpReview = {
  /** Provider-unique id, used as reviews.external_id and for R2R replies. */
  reviewId: string;
  authorName: string | null;
  /** Native 1–5 star rating. */
  rating: number | null;
  /** Review excerpt (~160 chars) — Fusion never returns the full text. */
  body: string | null;
  /** Link to the full review on Yelp. */
  url: string | null;
  reviewedAt: Date | null;
};

type RawYelpReview = {
  id?: string;
  url?: string;
  text?: string;
  rating?: number;
  time_created?: string;
  user?: { name?: string };
};

function parseYelpDate(value: string | undefined): Date | null {
  if (!value) return null;
  // Fusion returns "YYYY-MM-DD HH:MM:SS" without a timezone.
  const d = new Date(value.replace(" ", "T"));
  return Number.isNaN(d.getTime()) ? null : d;
}

function normalizeReview(raw: RawYelpReview): YelpReview | null {
  if (!raw.id) return null;
  return {
    reviewId: raw.id,
    authorName: raw.user?.name?.trim() || null,
    rating:
      typeof raw.rating === "number" && raw.rating >= 1 && raw.rating <= 5
        ? Math.round(raw.rating)
        : null,
    body: raw.text?.trim() || null,
    url: raw.url ?? null,
    reviewedAt: parseYelpDate(raw.time_created),
  };
}

/**
 * Fetch the review excerpts Fusion exposes for a business — one billed API
 * call, no pagination (plans cap the excerpts at 3–7 regardless of `limit`).
 * A 429 means the plan's daily quota is exhausted; retrying won't help until
 * it resets, so it fails with a clear message instead of retrying.
 */
export async function listYelpReviews(
  apiKey: string,
  businessIdOrAlias: string,
): Promise<YelpReview[]> {
  const params = new URLSearchParams({ limit: "50", sort_by: "yelp_sort" });
  const res = await fetch(
    `${FUSION_BASE}/businesses/${encodeURIComponent(businessIdOrAlias)}/reviews?${params}`,
    { headers: { Authorization: `Bearer ${apiKey}` } },
  );
  if (res.status === 429) {
    throw new Error(
      "Yelp Fusion daily API quota reached — the sync will pick up again after the quota resets.",
    );
  }
  if (!res.ok) {
    const body = await res.text().catch(() => "");
    throw new Error(`Yelp Fusion API ${res.status}: ${body.slice(0, 300)}`);
  }
  const data = (await res.json()) as { reviews?: RawYelpReview[] };
  const out: YelpReview[] = [];
  for (const raw of data.reviews ?? []) {
    const review = normalizeReview(raw);
    if (review) out.push(review);
  }
  return out;
}

/**
 * Publish a business response via the partner R2R API. Yelp enforces 20
 * responses per location per day and one response per review; emojis are
 * not supported in the response text.
 */
export async function replyToYelpReview(
  businessUserToken: string,
  reviewId: string,
  message: string,
): Promise<void> {
  const res = await fetch(`${R2R_BASE}/${encodeURIComponent(reviewId)}`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${businessUserToken}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      response_text: message,
      response_type: "public_comment",
    }),
  });
  if (!res.ok) {
    const body = await res.text().catch(() => "");
    if (res.status === 429) {
      throw new Error(
        "Yelp allows at most 20 review responses per location per day — try again tomorrow.",
      );
    }
    throw new Error(
      `Yelp reply failed (${res.status}): ${body.slice(0, 300)}`,
    );
  }
}
