import "server-only";

/**
 * Booking.com Connectivity Guest Review API client (no SDK). Credentials are
 * per-team: the property's connectivity machine account username + password,
 * entered in the connect dialog and stored in Supabase Vault on the team's
 * BOOKING review_sources row. The machine account must have review-api
 * permission (granted through the Booking.com Connectivity Partner Programme;
 * the API itself has no per-call cost).
 *
 * Auth: HTTP Basic with the machine account credentials on every request —
 * deliberately NOT the token-based scheme, whose token endpoint is capped at
 * 30 calls/hour. Connectivity endpoints default to 10,000 calls/minute per
 * machine account; 429 responses are retried once after the server's
 * Retry-After.
 *
 * APIs used (all JSON):
 *  - list:  GET  /review-api/properties/{propertyId}/reviews
 *           (limit + cursor pagination, from_date incremental filter)
 *  - reply: POST /review-api/properties/{propertyId}/reviews/{reviewId}
 *
 * Constraints from Booking.com:
 *  - Replies pass moderation before going live (up to ~48h).
 *  - Reviews with a score but no written comments cannot be replied to.
 *  - Retrieved reviews are for internal use; they may not be republished.
 */

const API_BASE = "https://supply-xml.booking.com/review-api";
const PAGE_SIZE = 100;
/** Upper bound on 429 backoff — a longer Retry-After fails the sync instead. */
const MAX_RETRY_AFTER_MS = 30_000;

export function bookingAuthHeader(username: string, password: string): string {
  return `Basic ${Buffer.from(`${username}:${password}`).toString("base64")}`;
}

/**
 * Normalize the user-entered "Booking.com property ID or URL" to the numeric
 * property (hotel) id the Review API is keyed on: a plain number, or a
 * `hotel_id` query param on an extranet/admin URL.
 */
export function parseBookingPropertyRef(ref: string): string | null {
  const trimmed = ref.trim();
  if (!trimmed) return null;
  if (/^\d+$/.test(trimmed)) return trimmed;
  const hotelId = trimmed.match(/[?&;]hotel_id=(\d+)/i);
  return hotelId ? hotelId[1] : null;
}

async function bookingFetch(
  url: string,
  auth: string,
  init: RequestInit = {},
  retried = false,
): Promise<Response> {
  const res = await fetch(url, {
    ...init,
    headers: {
      Authorization: auth,
      "Content-Type": "application/json",
      ...init.headers,
    },
  });
  if (res.status === 429 && !retried) {
    const retryAfterMs =
      Number.parseInt(res.headers.get("retry-after") ?? "", 10) * 1000 || 5000;
    if (retryAfterMs <= MAX_RETRY_AFTER_MS) {
      await new Promise((resolve) => setTimeout(resolve, retryAfterMs));
      return bookingFetch(url, auth, init, true);
    }
  }
  return res;
}

async function bookingGet<T>(url: string, auth: string): Promise<T> {
  const res = await bookingFetch(url, auth);
  if (!res.ok) {
    const body = await res.text().catch(() => "");
    throw new Error(
      `Booking.com API ${res.status} for ${url}: ${body.slice(0, 300)}`,
    );
  }
  return (await res.json()) as T;
}

/* ── Reviews ──────────────────────────────────────────────────────────── */

/** Normalized Booking.com review, shaped like TrustpilotReview for the sync. */
export type BookingReview = {
  /** Provider-unique id, used as reviews.external_id and for replies. */
  reviewId: string;
  authorName: string | null;
  /** Booking's 1–10 score mapped onto the 1–5 rating column. */
  rating: number | null;
  /** Raw 1–10 review score, kept in metadata. */
  score: number | null;
  title: string | null;
  body: string | null;
  reviewedAt: Date | null;
  /** Property reply already live on Booking.com, if any. */
  reply: { comment: string; updatedAt: Date | null } | null;
};

type RawBookingReply = { text?: string; last_change_timestamp?: string };

type RawBookingReview = {
  review_id?: string;
  created_timestamp?: string;
  content?: { headline?: string; positive?: string; negative?: string };
  scoring?: { review_score?: number };
  reviewer?: { name?: string };
  reply?: RawBookingReply;
  response?: RawBookingReply;
};

type ReviewsPage = {
  data?: { reviews?: RawBookingReview[] };
  meta?: { next_page?: string };
};

function parseDate(value: string | undefined): Date | null {
  if (!value) return null;
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? null : d;
}

/** Compose the guest's positive/negative comments into one review body. */
function composeBody(content: RawBookingReview["content"]): string | null {
  const positive = content?.positive?.trim();
  const negative = content?.negative?.trim();
  if (positive && negative) return `Liked: ${positive}\n\nDisliked: ${negative}`;
  return positive || negative || null;
}

function normalizeReview(raw: RawBookingReview): BookingReview | null {
  if (!raw.review_id) return null;
  const score = raw.scoring?.review_score;
  const hasScore = typeof score === "number" && score >= 1 && score <= 10;
  const reply = raw.reply ?? raw.response;
  const replyText = reply?.text?.trim();
  return {
    reviewId: raw.review_id,
    authorName: raw.reviewer?.name?.trim() || null,
    rating: hasScore ? Math.min(5, Math.max(1, Math.round(score / 2))) : null,
    score: hasScore ? score : null,
    title: raw.content?.headline?.trim() || null,
    body: composeBody(raw.content),
    reviewedAt: parseDate(raw.created_timestamp),
    reply: replyText
      ? { comment: replyText, updatedAt: parseDate(reply?.last_change_timestamp) }
      : null,
  };
}

/**
 * Page through reviews for a property, following the cursor from
 * meta.next_page. `fromDate` (YYYY-MM-DD) makes the pull incremental so
 * routine syncs don't re-fetch the property's whole history.
 */
export async function listBookingReviews(
  auth: string,
  propertyId: string,
  { fromDate, maxPages = 40 }: { fromDate?: string; maxPages?: number } = {},
): Promise<BookingReview[]> {
  const out: BookingReview[] = [];
  let cursor: string | null = null;
  for (let page = 0; page < maxPages; page++) {
    const params = new URLSearchParams({ limit: String(PAGE_SIZE) });
    if (fromDate) params.set("from_date", fromDate);
    if (cursor) params.set("cursor", cursor);
    const data: ReviewsPage = await bookingGet<ReviewsPage>(
      `${API_BASE}/properties/${propertyId}/reviews?${params}`,
      auth,
    );
    const batch = data.data?.reviews ?? [];
    for (const raw of batch) {
      const review = normalizeReview(raw);
      if (review) out.push(review);
    }
    if (batch.length === 0 || !data.meta?.next_page) break;
    // Pin the host: take only the cursor from the next_page link.
    try {
      cursor = new URL(data.meta.next_page, API_BASE).searchParams.get("cursor");
    } catch {
      cursor = null;
    }
    if (!cursor) break;
  }
  return out;
}

/**
 * Publish (or overwrite) the property reply on a Booking.com review. The
 * reply passes Booking.com moderation before it appears (up to ~48h).
 */
export async function replyToBookingReview(
  auth: string,
  propertyId: string,
  reviewId: string,
  message: string,
): Promise<void> {
  const res = await bookingFetch(
    `${API_BASE}/properties/${propertyId}/reviews/${encodeURIComponent(reviewId)}`,
    auth,
    { method: "POST", body: JSON.stringify({ reply: message }) },
  );
  const body = await res.text().catch(() => "");
  let errors: unknown[] = [];
  try {
    const parsed = JSON.parse(body) as { errors?: unknown[] };
    errors = parsed.errors ?? [];
  } catch {
    /* non-JSON body — rely on the status code */
  }
  if (!res.ok || errors.length > 0) {
    throw new Error(
      `Booking.com reply failed (${res.status}): ${body.slice(0, 300)}`,
    );
  }
}
