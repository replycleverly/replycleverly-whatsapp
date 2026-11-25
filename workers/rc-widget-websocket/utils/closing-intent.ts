/**
 * "Is this customer signing off?" — the trigger for the INSTANT post-chat CSAT
 * request.
 *
 * A customer who answers a solved question with "thank you" has told us the
 * chat is over, and that is the moment to ask them to rate it: waiting for the
 * idle window costs the rating (their tab is gone by then) and the goodwill
 * (nothing reads as more automated than a survey three minutes after goodbye).
 *
 * DELIBERATELY NOT AN LLM CALL. This runs on the customer's own turn, inline
 * with their reply, so it has to be free and instant — and the decision is
 * cheap to get right with a phrase list because the target is narrow: a SHORT
 * message that is nothing but gratitude or a farewell.
 *
 * Tight on purpose, in two directions:
 *   - "Thanks, but how do I cancel?" is a question with a polite prefix and
 *     must never match.
 *   - Bare acknowledgements ("got it", "perfect", "تمام") are NOT here. They
 *     read as "carry on" as often as "we're done", and a rating request in the
 *     middle of a live chat is worse than a late one.
 * Everything this misses still gets the request when the chat winds down
 * (the follow-up ladder, or the idle window), which is the safe direction to
 * fail.
 *
 * Dependency-free so it can be unit-tested with
 * `node --experimental-strip-types utils/closing-intent.test.ts`.
 */

/**
 * Longest message still considered a sign-off. A real closing remark is a
 * handful of words; past this the customer is saying something else and
 * happens to be polite about it.
 */
const MAX_CLOSING_WORDS = 8;

/** Hard character cap, so a wall of text without spaces cannot reach the list. */
const MAX_CLOSING_LENGTH = 120;

/**
 * Anything that makes the message a REQUEST rather than a farewell. Checked
 * first and absolutely: whatever politeness surrounds it, the conversation is
 * not over.
 *
 * Kept to markers that cannot appear in an ordinary sign-off — bare auxiliaries
 * ("is", "do", "are") are excluded on purpose, since "that is all" is a
 * farewell and would fail such a test.
 */
const QUESTION_MARKERS: RegExp[] = [
	/[?？؟]/,
	// Interrogatives: a question wherever they land.
	/(?:^|\s)(?:what|whats|how|when|where|why|which|who|whose|whom)(?:\s|$)/,
	// Auxiliary + subject: unambiguous asks, anywhere in the message.
	/(?:^|\s)(?:can|could|would|will|do|does|did|are|is)\s+(?:you|i|it|they|we|there|this|that)(?:\s|$)/,
	/(?:^|\s)(?:i\s+(?:need|want|have)|please\s+(?:send|tell|give|help|explain|check|confirm|share))(?:\s|$)/,
	// Arabic interrogatives and requests.
	/(?:^|\s)(?:ما|ماذا|كيف|متى|اين|أين|لماذا|ليش|هل|ممكن|ابغى|أبغى|اريد|أريد|محتاج|عايز)(?:\s|$)/,
];

/**
 * The sign-off vocabulary. A message must contain one of these to qualify —
 * shortness alone is never enough ("ok", "yes", "5 people" are not farewells).
 *
 * English plus Arabic, the two languages the widget is deployed in today. An
 * unlisted language falls through to the idle close.
 */
const CLOSING_PHRASES = [
	// English — gratitude
	'thank you',
	'thanks',
	'thankyou',
	'thank u',
	'thx',
	'tysm',
	'ty',
	'appreciate it',
	'appreciated',
	'much appreciated',
	'many thanks',
	// English — explicit "we're done"
	'that is all',
	'thats all',
	'nothing else',
	'no thanks',
	'no thank you',
	'goodbye',
	'good bye',
	'bye',
	'cheers',
	'have a good day',
	'have a nice day',
	// Arabic — gratitude / farewell
	'شكرا',
	'اشكرك',
	'أشكرك',
	'مشكور',
	'مشكورة',
	'تسلم',
	'تسلمين',
	'يعطيك العافية',
	'ما قصرت',
	'مع السلامة',
	'الى اللقاء',
	'إلى اللقاء',
];

/**
 * Fold a message to comparable text: Latin diacritics and Arabic tashkeel
 * dropped, every non-letter/digit (emoji and punctuation included) reduced to a
 * space, so "Thanks!!! 🙏" and "شكراً" read as "thanks" and "شكرا".
 */
function normalize(message: string): string {
	return (
		message
			.normalize('NFKD')
			.replace(/[\u0300-\u036f\u0610-\u061a\u064b-\u065f\u0670\u06d6-\u06dc]/g, '')
			// Apostrophes are DROPPED, not spaced: "that's all" has to fold onto the
			// same text as "thats all", or contractions would split into non-words.
			.replace(/['\u2018\u2019\u02bc]/g, '')
			.replace(/[^\p{L}\p{N}\s]/gu, ' ')
			.replace(/\s+/g, ' ')
			.trim()
			.toLowerCase()
	);
}

/** True for a phrase written entirely in the Latin alphabet, which is what
 *  decides whether a word-boundary match is available (Arabic has none). */
function isLatin(text: string): boolean {
	return /^[a-z0-9 ]+$/.test(text);
}

/**
 * True when the message is a bare closing remark — gratitude or a farewell with
 * no question left in it.
 *
 * The caller still has to check that the conversation is one the AI handled
 * alone and has not already been asked to rate; this answers the language
 * question only.
 *
 * @param message - The customer's raw message text.
 */
export function isClosingRemark(message: string): boolean {
	if (typeof message !== 'string') {
		return false;
	}
	const raw = message.trim();
	if (!raw || raw.length > MAX_CLOSING_LENGTH) {
		return false;
	}
	// Run the question test on the raw text as well: normalization strips the
	// "?" that is the strongest signal of all.
	if (QUESTION_MARKERS.some((pattern) => pattern.test(raw.toLowerCase()))) {
		return false;
	}

	const text = normalize(raw);
	if (!text) {
		return false;
	}
	if (QUESTION_MARKERS.some((pattern) => pattern.test(text))) {
		return false;
	}
	if (text.split(' ').length > MAX_CLOSING_WORDS) {
		return false;
	}

	return CLOSING_PHRASES.some((phrase) => {
		const needle = normalize(phrase);
		if (!needle) return false;
		// Word-boundary match for Latin phrases so "ty" cannot fire inside
		// another word; Arabic matches as a substring, which its morphology
		// (prefixed conjunctions like "وشكرا") actually needs.
		return isLatin(needle) ? new RegExp(`(?:^|\\s)${needle}(?:\\s|$)`).test(text) : text.includes(needle);
	});
}

/**
 * The question the worker's own notices end on ("…we'll get back to you
 * shortly. Is there anything else I can help you with?"). One constant so the
 * notice and the detector below cannot drift apart.
 */
export const ANYTHING_ELSE_QUESTION = 'Is there anything else I can help you with?';

/**
 * How a message that asks "anything else?" ends, folded (see normalize). Matched
 * at the END only: a question buried mid-message is not what the customer's next
 * line answers.
 */
const FOLLOW_UP_QUESTION_TAILS = [
	'anything else i can help you with',
	'anything else i can help with',
	'anything else i can do for you',
	'any further questions',
	'any other questions',
	'anything else',
];

/**
 * True when a message ends by asking whether the customer needs anything else.
 *
 * That question can come from three places — the configured follow-up nudge, the
 * worker's own ticket notice (a SYSTEM message), or the AI closing an answer —
 * and a bare "no" / "thats it" after any of them is the customer declining, not
 * a new request. Answering only the exact nudge text left the other two blind:
 * "thats it." after the ticket notice was read as a request for a person.
 */
export function endsWithFollowUpQuestion(content: string): boolean {
	if (typeof content !== 'string') return false;
	const text = normalize(content);
	if (!text) return false;
	return FOLLOW_UP_QUESTION_TAILS.some((tail) => text.endsWith(tail));
}

/**
 * Answers that close the chat ONLY when they reply to the follow-up question
 * ("Do you have any further questions?"). Out of context "no" or "all good" is
 * an answer to whatever the assistant just asked — which is exactly why these
 * are not in CLOSING_PHRASES — but under the follow-up question they are the
 * customer saying the conversation is over.
 */
const FOLLOW_UP_DECLINE_PHRASES = [
	// English
	'no',
	'nope',
	'nah',
	'no more',
	'no more questions',
	'nothing',
	'nothing more',
	'not really',
	'thats it',
	'that is it',
	'all good',
	'im good',
	'i am good',
	'im fine',
	'i am fine',
	'all set',
	'im done',
	'done',
	'we are done',
	'were done',
	// Arabic
	'لا',
	'لأ',
	'لا شي',
	'لا شيء',
	'خلاص',
	'بس كذا',
	'كذا تمام',
];

/**
 * True when the customer's answer to the follow-up question means "nothing
 * else" — a bare decline, or any closing remark (isClosingRemark). The caller
 * is responsible for checking that the follow-up question really was the
 * assistant's last message before this one.
 *
 * @param message - The customer's raw message text.
 */
export function isFollowUpDecline(message: string): boolean {
	if (isClosingRemark(message)) {
		return true;
	}
	if (typeof message !== 'string') {
		return false;
	}
	const raw = message.trim();
	if (!raw || raw.length > MAX_CLOSING_LENGTH) {
		return false;
	}
	if (QUESTION_MARKERS.some((pattern) => pattern.test(raw.toLowerCase()))) {
		return false;
	}
	const text = normalize(raw);
	if (!text || QUESTION_MARKERS.some((pattern) => pattern.test(text))) {
		return false;
	}
	// The whole message has to be the decline (optionally with thanks, which
	// isClosingRemark already caught): "no, the other one" is a correction,
	// not a goodbye.
	const declines = FOLLOW_UP_DECLINE_PHRASES.map(normalize);
	if (declines.includes(text)) {
		return true;
	}
	// "No, I'm good" / "nope that's it": a leading no followed by another decline.
	const rest = text.replace(/^(?:no|nope|nah|لا)\s+/, '');
	return rest !== text && declines.includes(rest);
}
