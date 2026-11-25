import "server-only";

import { isNangoConfigured } from "./nango";

/**
 * Google Business Profile API client (no SDK). OAuth and token refresh are
 * owned by Nango (see `lib/reviews/nango.ts`) — this module only makes
 * authenticated API calls given an access token Nango minted for the team's
 * connection. Reviews require OAuth as the business owner (service accounts
 * cannot access GBP data), which the Nango integration handles.
 *
 * APIs used (the reviews surface still lives on the legacy v4 API):
 *  - accounts:  mybusinessaccountmanagement.googleapis.com/v1
 *  - locations: mybusinessbusinessinformation.googleapis.com/v1
 *  - reviews:   mybusiness.googleapis.com/v4  (list / reply)
 */

const ACCOUNTS_API = "https://mybusinessaccountmanagement.googleapis.com/v1";
const LOCATIONS_API = "https://mybusinessbusinessinformation.googleapis.com/v1";
const REVIEWS_API = "https://mybusiness.googleapis.com/v4";

/** Google reviews are connectable when Nango (the OAuth broker) is configured. */
export function isGoogleReviewsConfigured(): boolean {
  return isNangoConfigured();
}

/* ── API helpers ──────────────────────────────────────────────────────── */

async function googleGet<T>(url: string, accessToken: string): Promise<T> {
  const res = await fetch(url, {
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  if (!res.ok) {
    const body = await res.text().catch(() => "");
    throw new Error(`Google API ${res.status} for ${url}: ${body.slice(0, 300)}`);
  }
  return (await res.json()) as T;
}

/** GBP business location the user can pull reviews from. */
export type GoogleLocation = {
  /** Full v4 review path: `accounts/{aid}/locations/{lid}`. */
  name: string;
  title: string;
};

/** List every location across all GBP accounts the user granted access to. */
export async function listGoogleLocations(
  accessToken: string,
): Promise<GoogleLocation[]> {
  const { accounts } = await googleGet<{
    accounts?: Array<{ name?: string; accountName?: string }>;
  }>(`${ACCOUNTS_API}/accounts`, accessToken);

  const locations: GoogleLocation[] = [];
  for (const account of accounts ?? []) {
    if (!account.name) continue; // "accounts/{aid}"
    let pageToken: string | undefined;
    do {
      const params = new URLSearchParams({
        readMask: "name,title",
        pageSize: "100",
      });
      if (pageToken) params.set("pageToken", pageToken);
      const page = await googleGet<{
        locations?: Array<{ name?: string; title?: string }>;
        nextPageToken?: string;
      }>(
        `${LOCATIONS_API}/${account.name}/locations?${params.toString()}`,
        accessToken,
      );
      for (const loc of page.locations ?? []) {
        if (!loc.name) continue; // "locations/{lid}"
        locations.push({
          name: `${account.name}/${loc.name}`,
          title: loc.title ?? loc.name,
        });
      }
      pageToken = page.nextPageToken;
    } while (pageToken);
  }
  return locations;
}

/* ── Reviews (v4) ─────────────────────────────────────────────────────── */

const STAR_RATINGS: Record<string, number> = {
  ONE: 1,
  TWO: 2,
  THREE: 3,
  FOUR: 4,
  FIVE: 5,
};

export type GoogleReview = {
  /** Provider-unique id, used as reviews.external_id. */
  reviewId: string;
  /** Full resource name — needed to post a reply. */
  name: string;
  authorName: string | null;
  rating: number | null;
  body: string | null;
  reviewedAt: Date | null;
  updatedAt: Date | null;
  /** Reply already live on Google (made here or elsewhere), if any. */
  reply: { comment: string; updatedAt: Date | null } | null;
};

type RawGoogleReview = {
  reviewId?: string;
  name?: string;
  reviewer?: { displayName?: string; isAnonymous?: boolean };
  starRating?: string;
  comment?: string;
  createTime?: string;
  updateTime?: string;
  reviewReply?: { comment?: string; updateTime?: string };
};

function parseDate(value: string | undefined): Date | null {
  if (!value) return null;
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? null : d;
}

function normalizeReview(raw: RawGoogleReview): GoogleReview | null {
  if (!raw.reviewId || !raw.name) return null;
  return {
    reviewId: raw.reviewId,
    name: raw.name,
    authorName: raw.reviewer?.isAnonymous
      ? null
      : (raw.reviewer?.displayName?.trim() ?? null),
    rating: STAR_RATINGS[raw.starRating ?? ""] ?? null,
    body: raw.comment?.trim() || null,
    reviewedAt: parseDate(raw.createTime),
    updatedAt: parseDate(raw.updateTime),
    reply: raw.reviewReply?.comment
      ? {
          comment: raw.reviewReply.comment,
          updatedAt: parseDate(raw.reviewReply.updateTime),
        }
      : null,
  };
}

/**
 * Page through every review for a location (`accounts/{aid}/locations/{lid}`),
 * newest first as returned by Google.
 */
export async function listGoogleReviews(
  accessToken: string,
  locationPath: string,
  maxPages = 20,
): Promise<GoogleReview[]> {
  const out: GoogleReview[] = [];
  let pageToken: string | undefined;
  for (let page = 0; page < maxPages; page++) {
    const params = new URLSearchParams({ pageSize: "50" });
    if (pageToken) params.set("pageToken", pageToken);
    const data = await googleGet<{
      reviews?: RawGoogleReview[];
      nextPageToken?: string;
    }>(`${REVIEWS_API}/${locationPath}/reviews?${params.toString()}`, accessToken);
    for (const raw of data.reviews ?? []) {
      const review = normalizeReview(raw);
      if (review) out.push(review);
    }
    pageToken = data.nextPageToken;
    if (!pageToken) break;
  }
  return out;
}

/** Publish (or overwrite) the business reply on a Google review. */
export async function replyToGoogleReview(
  accessToken: string,
  reviewName: string,
  comment: string,
): Promise<void> {
  const res = await fetch(`${REVIEWS_API}/${reviewName}/reply`, {
    method: "PUT",
    headers: {
      Authorization: `Bearer ${accessToken}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ comment }),
  });
  if (!res.ok) {
    const body = await res.text().catch(() => "");
    throw new Error(
      `Google reply failed (${res.status}): ${body.slice(0, 300)}`,
    );
  }
}
