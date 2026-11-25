/**
 * The CSAT rating CONTRACT: what counts as a pending request, and what counts
 * as a rating reply. Deliberately dependency-free (no "server-only", no imports)
 * so the same rules can be used from either side of the app and unit-tested
 * with `node --experimental-strip-types lib/ai/csat-rating.test.ts`.
 *
 * Mirrored by workers/rc-widget-websocket/utils/csat-rating.ts, which is where
 * the chat worker enforces it. Both read and write the same three columns on
 * `conversations` (drizzle/conversations_csat_columns.sql):
 *   csat_requested_at : the request was sent (NULL = never asked)
 *   csat_rating       : the captured 1–5 score (NULL = not rated)
 *   csat_rated_at     : when that score came in
 * Keep the two files in sync.
 */

/** Index 0 = score 1 … index 4 = score 5. */
export const CSAT_EMOJI_FACES = ["😡", "🙁", "😐", "🙂", "😍"];

/**
 * How long a sent CSAT request stays answerable — the ONE place the window is
 * defined on this side. Mirrors CSAT_REPLY_WINDOW_MS in
 * workers/rc-widget-websocket/utils/csat-rating.ts, where the chat worker
 * enforces it; keep the two identical.
 *
 * Unbounded, "awaiting a rating" would be permanent: a finished conversation
 * would never stop treating the customer's next message as a score.
 */
export const CSAT_REPLY_WINDOW_MS = 15 * 60 * 1000;

/**
 * The CSAT columns on a conversation row. Timestamps are whatever the caller
 * has — a Date from Drizzle, a string from PostgREST in the worker.
 */
export type CsatState = {
  csatRequestedAt?: Date | string | null;
  csatRating?: number | null;
};

/** True when the row carries a valid captured 1–5 rating. */
export function hasCsatRating(row: CsatState): boolean {
  const rating = row.csatRating;
  return (
    typeof rating === "number" &&
    Number.isInteger(rating) &&
    rating >= 1 &&
    rating <= 5
  );
}

/**
 * True when a CSAT request has been sent, is still unanswered, and the reply
 * window has not closed. An unparseable timestamp fails closed (not pending).
 *
 * An expired request keeps csat_requested_at set — that a request WAS sent is a
 * fact worth keeping, and hasCsatBeenHandled reads it so we never ask twice —
 * it simply stops being pending, so it can no longer intercept a message.
 */
export function isCsatPending(
  row: CsatState,
  now: number = Date.now(),
): boolean {
  if (!row.csatRequestedAt || hasCsatRating(row)) {
    return false;
  }
  const requestedAt =
    row.csatRequestedAt instanceof Date
      ? row.csatRequestedAt.getTime()
      : Date.parse(row.csatRequestedAt);
  if (!Number.isFinite(requestedAt)) {
    return false;
  }
  // A future timestamp (clock skew) counts as just-sent, not as expired.
  return now - requestedAt < CSAT_REPLY_WINDOW_MS;
}

/**
 * True when a CSAT request has already been sent OR a rating already captured,
 * so we never ask the same conversation twice. Both senders check it — the
 * Resolve flow and the worker's idle path. Unlike isCsatPending this is NOT
 * time-bounded: an expired request still means "we already asked".
 */
export function hasCsatBeenHandled(row: CsatState): boolean {
  return Boolean(row.csatRequestedAt) || hasCsatRating(row);
}

/**
 * Longest reply still considered a possible rating. A rating is a glyph or a
 * couple of characters; anything longer is a sentence, and a sentence is a
 * question for the business — never a score.
 */
const MAX_CSAT_REPLY_LENGTH = 24;

/**
 * The accepted numeric forms. Every pattern is anchored to the WHOLE reply:
 * the message must BE a rating, not merely contain a digit.
 */
const NUMERIC_RATING_PATTERNS: RegExp[] = [
  /^([1-5])$/, // "4"
  /^([1-5])\s*\/\s*5$/, // "4/5", "4 / 5"
  /^([1-5])\s+(?:out\s+of|of)\s+5$/i, // "4 out of 5"
  /^([1-5])\s*(?:\/\s*5\s*)?stars?$/i, // "4 stars", "4/5 stars"
  /^(?:rating|score|csat)\s*[:=-]?\s*([1-5])(?:\s*\/\s*5)?$/i, // "rating: 4"
];

/** The scale's own emoji face, alone or with its number ("😍", "🙂 4"). */
function parseEmojiFaceReply(text: string): number | null {
  const faces = CSAT_EMOJI_FACES.filter((face) => text.includes(face));
  // No face, or a mix of faces — neither is a score.
  if (faces.length !== 1) {
    return null;
  }
  const score = CSAT_EMOJI_FACES.indexOf(faces[0]) + 1;
  const rest = text.split(faces[0]).join("").replace(/[\uFE0F\s]/g, "");
  if (rest === "") {
    return score;
  }
  // The emoji_number style writes both ("🙂 4"); the digit has to agree.
  return rest === String(score) ? score : null;
}

/** A star reply ("★★★", "★★★☆☆") — the filled stars are the score. */
function parseStarReply(text: string): number | null {
  const compact = text.replace(/[\s\uFE0F]/g, "");
  if (!/^[★⭐]{1,5}[☆✩]*$/.test(compact)) {
    return null;
  }
  return (compact.match(/[★⭐]/g) ?? []).length;
}

/**
 * Parse a customer message into a 1–5 rating, or null when the message is not
 * a rating at all.
 *
 * STRICT BY DESIGN: the reply has to be the score and nothing else — a bare
 * digit ("4"), an out-of-five form ("4/5", "4 out of 5"), a starred number
 * ("4 stars"), an explicit label ("rating: 4"), or the scale's own glyphs
 * ("😍", "🙂 4", "★★★"). Decoration around it (quotes, a trailing "." or "!")
 * is ignored; anything else is not.
 *
 * The invariant this protects: CSAT capture must never consume a legitimate
 * customer message. "Table for 4 please", "I have 4 questions", "There are 5
 * people" and "My booking number is 4" all parse to null and flow on as normal
 * messages — losing a data point is recoverable, swallowing a customer's
 * question is not.
 *
 * Mirrored in workers/rc-widget-websocket/utils/csat-rating.ts.
 */
export function parseCsatRating(message: string): number | null {
  if (typeof message !== "string") {
    return null;
  }
  const text = message.trim();
  if (!text || text.length > MAX_CSAT_REPLY_LENGTH) {
    return null;
  }

  // Strip only decoration the customer may wrap the reply in — surrounding
  // quotes/brackets and closing sentence punctuation ("5!", "'4'").
  const cleaned = text
    .replace(/^["'“”‘’(\[\s]+/, "")
    .replace(/["'“”‘’)\]\s]+$/, "")
    .replace(/[.!?！。]+$/, "")
    .trim();
  if (!cleaned) {
    return null;
  }

  const faceScore = parseEmojiFaceReply(cleaned);
  if (faceScore !== null) {
    return faceScore;
  }

  const starScore = parseStarReply(cleaned);
  if (starScore !== null) {
    return starScore;
  }

  for (const pattern of NUMERIC_RATING_PATTERNS) {
    const match = cleaned.match(pattern);
    if (match) {
      return Number(match[1]);
    }
  }

  return null;
}
