/**
 * The CSAT rating CONTRACT: what counts as a pending request, and what counts
 * as a rating reply. Deliberately dependency-free so it can be reasoned about
 * (and unit-tested with `node utils/csat-rating.test.ts`) without a Worker
 * runtime, a database, or a logger.
 *
 * Mirrored by lib/ai/csat-rating.ts in the dashboard — the two pipelines write
 * and read the same three columns on `conversations`
 * (drizzle/conversations_csat_columns.sql):
 *   csat_requested_at : the request was sent (NULL = never asked)
 *   csat_rating       : the captured 1–5 score (NULL = not rated)
 *   csat_rated_at     : when that score came in
 * Keep the two files in sync.
 */

/** Index 0 = score 1 … index 4 = score 5. Matches lib/tickets/csat-display.ts. */
export const CSAT_EMOJI_FACES = ['😡', '🙁', '😐', '🙂', '😍'];

/**
 * How long a sent CSAT request stays answerable — the ONE place the window is
 * defined for this worker; every caller (ChatRoom capture, widget middleware)
 * reads it from here.
 *
 * The prompt goes out after 3 minutes of silence (CSAT_IDLE_PROMPT_MS) and the
 * conversation is closed at the 15-minute idle mark, so this is roughly "until
 * the customer's tab is certainly gone".
 *
 * Without a bound, "awaiting a rating" would be permanent: a finished
 * conversation would keep treating the customer's next message as a score, and
 * a standalone digit typed days later ("I need 2 licenses") would be swallowed.
 */
export const CSAT_REPLY_WINDOW_MS = 15 * 60 * 1000;

/**
 * The CSAT columns as PostgREST returns them: timestamps arrive as ISO strings,
 * the rating as a number.
 */
export type CsatState = {
	csat_requested_at?: string | null;
	csat_rating?: number | null;
};

/** True when a 1–5 rating has already been captured on this conversation. */
export function hasCsatRating(row: CsatState): boolean {
	const rating = row.csat_rating;
	return typeof rating === 'number' && Number.isInteger(rating) && rating >= 1 && rating <= 5;
}

/**
 * True when a CSAT request has been sent, is still unanswered, and the reply
 * window has not closed. An unparseable timestamp fails closed (not pending) —
 * the cost is one lost data point, against a conversation that never stops
 * treating the customer's next number as a rating.
 *
 * An expired request keeps csat_requested_at set (that a request WAS sent is a
 * fact worth keeping, and hasCsatBeenHandled reads it so we never ask twice) —
 * it simply stops being pending, so it can no longer intercept a message.
 *
 * @param row - The conversation's CSAT columns.
 * @param now - Clock override, for callers that need a fixed reference point.
 */
export function isCsatPending(row: CsatState, now: number = Date.now()): boolean {
	if (!row.csat_requested_at || hasCsatRating(row)) {
		return false;
	}
	const requestedAt = Date.parse(row.csat_requested_at);
	if (!Number.isFinite(requestedAt)) {
		return false;
	}
	const elapsed = now - requestedAt;
	// A future timestamp (clock skew) is treated as just-sent, not as expired.
	return elapsed < CSAT_REPLY_WINDOW_MS;
}

/**
 * True when this conversation has already been asked OR already rated — the
 * one-request-per-conversation guarantee shared with the dashboard's
 * hasCsatBeenHandled. Unlike isCsatPending this is NOT time-bounded: an expired
 * request still means "we already asked".
 */
export function hasCsatBeenHandled(row: CsatState): boolean {
	return Boolean(row.csat_requested_at) || hasCsatRating(row);
}

/**
 * Longest reply still considered a possible rating. A rating is a glyph or a
 * couple of characters; anything longer is a sentence, and a sentence is a
 * question for the business — never a score.
 */
const MAX_CSAT_REPLY_LENGTH = 24;

/**
 * The accepted numeric forms. Every pattern is anchored to the WHOLE reply:
 * the message must BE a rating, not merely contain a digit. This is what keeps
 * "Table for 4 please" or "My booking number is 4" out of the CSAT column.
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
	const rest = text
		.split(faces[0])
		.join('')
		.replace(/[\uFE0F\s]/g, '');
	if (rest === '') {
		return score;
	}
	// The emoji_number style writes both ("🙂 4"); the digit has to agree.
	return rest === String(score) ? score : null;
}

/** A star reply ("★★★", "★★★☆☆") — the filled stars are the score. */
function parseStarReply(text: string): number | null {
	const compact = text.replace(/[\s\uFE0F]/g, '');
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
 * Mirrored in lib/ai/csat-rating.ts — keep the two in sync.
 */
export function parseCsatRating(message: string): number | null {
	if (typeof message !== 'string') {
		return null;
	}
	const text = message.trim();
	if (!text || text.length > MAX_CSAT_REPLY_LENGTH) {
		return null;
	}

	// Strip only decoration the customer may wrap the reply in — surrounding
	// quotes/brackets and closing sentence punctuation ("5!", "'4'").
	const cleaned = text
		.replace(/^["'“”‘’(\[\s]+/, '')
		.replace(/["'“”‘’)\]\s]+$/, '')
		.replace(/[.!?！。]+$/, '')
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
