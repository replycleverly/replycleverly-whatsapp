/**
 * Pure text → contact-details extraction. No I/O, no Supabase, no logger —
 * contact-capture.ts owns all the persistence and re-exports what callers used
 * to import from it, so this split is invisible to existing call sites.
 *
 * It is a separate module for two reasons: the voice channel needs the same
 * primitives without dragging the DB layer in, and a module with zero runtime
 * imports is the only kind `node --experimental-strip-types` can load directly,
 * which is what makes contact-extraction.test.ts possible.
 *
 * Two entry points, one per channel:
 *   - extractVolunteeredContactDetails  typed chat; runs on every message
 *   - extractVoicedContactDetails       a spoken turn, read against the
 *                                       question that prompted it
 */

export type ExtractedContactDetails = {
	name?: string;
	email?: string;
	phone?: string;
	/** Custom data-collection answers keyed by field key → contacts.metadata.collected. */
	extra?: Record<string, string>;
};

/**
 * Filler / structural words that show up in contact-details replies but are
 * never a person's name. A candidate name segment containing any of these is
 * rejected, so "yes my number is …" or "I want pricing" never yields a name.
 */
const NON_NAME_TOKENS = new Set([
	'my', 'me', 'is', 'are', 'am', 'the', 'a', 'an', 'and', 'or', 'for', 'to', 'of', 'in', 'on', 'at', 'it', 'its',
	'yes', 'no', 'ok', 'okay', 'hi', 'hello', 'hey', 'thanks', 'thank', 'please', 'sure', 'here', 'there',
	'name', 'email', 'mail', 'phone', 'mobile', 'number', 'contact', 'details', 'detail', 'info', 'id',
	'this', 'that', 'i', "i'm", 'im', 'you', 'we', 'want', 'need', 'book', 'booking', 'cancel', 'help',
	'looking', 'price', 'pricing', 'ticket', 'tickets', 'now',
	// Words that follow "I'm …" when it describes a state rather than a name.
	'interested', 'calling', 'trying', 'wondering', 'asking', 'waiting', 'sorry',
	'fine', 'good', 'well', 'back', 'still', 'not', 'but', 'just', 'new',
]);

/**
 * True when a segment reads like a person's name: 1–4 tokens, each purely
 * alphabetic (letters plus apostrophes/hyphens/dots for names like O'Brien or
 * Jean-Luc), and none of them a filler/structural word. Case-insensitive so a
 * lowercase "wasim mukadam" still passes.
 */
function looksLikeName(segment: string): boolean {
	const cleaned = segment.trim().replace(/^[-:\s]+|[.,;:\s]+$/g, '');
	if (!cleaned) return false;
	const tokens = cleaned.split(/\s+/);
	if (tokens.length < 1 || tokens.length > 4) return false;
	return tokens.every((tok) => /^[A-Za-z][A-Za-z'’.-]*$/.test(tok) && !NON_NAME_TOKENS.has(tok.toLowerCase()));
}

/**
 * Pull a name from the message, most-explicit signal first:
 *  1. lead-in phrasing — "my name is …", "I am …", "this is …";
 *  2. an explicit label — "Name: Wasim Mukadam";
 *  3. a list-style reply — "Wasim Mukadam, 30704706, wasim@x.com" — but ONLY
 *     when the same message also carried an email or phone. That co-occurrence
 *     is a strong "this is a contact-details reply" signal, which is what keeps
 *     casual chatter ("ok thanks") from ever being read as a name even though
 *     this runs on every customer message.
 */
function extractNameFromMessage(text: string, matched: { email?: string; phone?: string }): string | undefined {
	const leadIn = text.match(/\b(my name is|i am|i'm|this is)\s*[:\-]?\s*([A-Za-z][A-Za-z .'’-]{1,39})/i);
	if (leadIn) {
		// The capture deliberately runs past the name, so keep only the leading run
		// of name-like tokens: "my name is Rafi and my number is …" yields "Rafi"
		// rather than being rejected wholesale for length.
		const words = leadIn[2].trim().split(/\s+/);
		const nameTokens: string[] = [];
		for (const word of words) {
			const cleaned = word.replace(/[.,;:]+$/, '');
			if (!looksLikeName(cleaned)) break;
			nameTokens.push(cleaned);
			if (nameTokens.length === 4) break;
		}
		// "my name is X" states a name outright. "I'm X" / "this is X" just as often
		// describe a state ("I'm interested in a booking"), so those weaker lead-ins
		// additionally require the name to run to the end of its clause — the
		// capture charset stops at punctuation and digits, so consuming every
		// captured word IS that check. It costs "I'm Rafi and I need help", which is
		// the right trade against reading "regarding" off "this is regarding …".
		const statesAName = /^my name is$/i.test(leadIn[1].trim());
		if (nameTokens.length > 0 && (statesAName || nameTokens.length === words.length)) {
			return nameTokens.join(' ');
		}
	}

	const labeled = text.match(/\bname\s*[:\-]\s*([A-Za-z][A-Za-z .'’-]{1,39})/i);
	if (labeled) {
		const name = labeled[1].trim().replace(/[.\s]+$/, '');
		if (looksLikeName(name)) return name;
	}

	if (matched.email || matched.phone) {
		let leftover = text;
		if (matched.email) leftover = leftover.replace(matched.email, ' ');
		if (matched.phone) leftover = leftover.replace(matched.phone, ' ');
		for (const segment of leftover.split(/[,\n;|/]+/)) {
			if (looksLikeName(segment)) return segment.trim().replace(/^[-:\s]+|[.,;:\s]+$/g, '');
		}
	}

	return undefined;
}

/**
 * Best-effort extraction of volunteered contact details from a free-text
 * customer message. Email/phone use high-precision patterns; the name comes
 * from explicit phrasing/labels, or — when the same message also carries an
 * email or phone — from a list-style "Name, phone, email" reply (see
 * extractNameFromMessage). This runs on EVERY customer message, so name
 * extraction is deliberately gated on those signals to avoid turning ordinary
 * chatter into a contact name.
 */
export function extractVolunteeredContactDetails(message: string): ExtractedContactDetails {
	const out: ExtractedContactDetails = {};
	const text = message ?? '';

	const email = text.match(/[\w.+-]+@[\w-]+\.[\w.-]+/);
	if (email) out.email = email[0].trim();

	const phoneRaw = text.match(/\+?\d[\d\s().-]{6,}\d/);
	if (phoneRaw) {
		const digits = phoneRaw[0].replace(/[^\d+]/g, '');
		if (digits.replace(/\D/g, '').length >= 7) out.phone = digits;
	}

	const name = extractNameFromMessage(text, { email: email?.[0], phone: phoneRaw?.[0] });
	if (name) out.name = name;

	return out;
}

/* ─────────────────────────── Voice ─────────────────────────── */

/**
 * VOICE vs TYPED CAPTURE
 *
 * The patterns above assume a customer who TYPED their details. A caller does
 * not type, and the two differences break every one of them:
 *
 *   1. A spoken answer is bare. "What's your name?" → "Rafi" carries no lead-in
 *      ("my name is …"), no label, and no co-occurring email/phone, so
 *      extractNameFromMessage has nothing to key off. The question the caller
 *      was answering is the missing signal, and only the browser knows it —
 *      hence the `question` argument, sent alongside the turn.
 *   2. Speech-to-text renders digits as WORDS. "three zero seven zero four
 *      seven zero six" contains no digit for the phone pattern to match, and an
 *      email arrives as "rafi at gmail dot com".
 *
 * So: normalise spoken numbers and emails, then let the question license the
 * fields the caller was actually asked for. Everything stays fill-missing at the
 * persistence layer, so a wrong read never overwrites a value already on file.
 */

/** Which contact fields a question is asking for. */
export type ContactField = 'name' | 'email' | 'phone';

const DIGIT_WORDS: Record<string, string> = {
	zero: '0', oh: '0', o: '0', nought: '0', naught: '0',
	one: '1', two: '2', three: '3', four: '4', five: '5',
	six: '6', seven: '7', eight: '8', nine: '9',
};

/** "double four" → 44, "triple eight" → 888 — how numbers are read aloud. */
const REPEAT_WORDS: Record<string, number> = { double: 2, triple: 3, treble: 3 };

/** Hesitation noise mid-number; it must not split the run it lands in. */
const FILLER_WORDS = new Set(['uh', 'um', 'er', 'erm', 'ah', 'hmm', 'mm']);

/** Longer than any real number (E.164 caps at 15) ⇒ not a phone number. */
const MAX_PHONE_DIGITS = 18;

/**
 * Every run of consecutive spoken/written digits in the text, in order. A word
 * that is neither a digit, a repeat word nor filler ENDS the current run, which
 * is what keeps "five five six six then email me" from swallowing the tail.
 */
function spokenDigitRuns(text: string): string[] {
	const runs: string[] = [];
	let current = '';
	let repeat = 0;

	const flush = () => {
		if (current.replace(/\D/g, '').length > 0) runs.push(current);
		current = '';
		repeat = 0;
	};

	const tokens = text.toLowerCase().match(/\+|\d+|[a-z]+/g) ?? [];
	for (const token of tokens) {
		// Speech-to-text writes an international prefix either way: "+974…" when
		// it recognises the symbol, "plus nine seven four…" when it does not.
		if (token === '+' || token === 'plus') {
			flush();
			current = '+'; // keep the prefix on the front of the run
			continue;
		}
		if (/^\d+$/.test(token)) {
			current += token;
			repeat = 0;
			continue;
		}
		if (token in REPEAT_WORDS) {
			repeat = REPEAT_WORDS[token];
			continue;
		}
		const digit = DIGIT_WORDS[token];
		if (digit !== undefined) {
			current += repeat > 0 ? digit.repeat(repeat) : digit;
			repeat = 0;
			continue;
		}
		if (FILLER_WORDS.has(token)) continue;
		flush();
	}
	flush();
	return runs;
}

/** The longest plausible phone number spoken in the text, or undefined. */
function spokenPhone(text: string): string | undefined {
	let best: string | undefined;
	let bestLength = 0;
	for (const run of spokenDigitRuns(text)) {
		const length = run.replace(/\D/g, '').length;
		if (length < 7 || length > MAX_PHONE_DIGITS) continue;
		if (length > bestLength) {
			best = run;
			bestLength = length;
		}
	}
	return best;
}

/** Spoken punctuation inside an address: "dot" → ".", "underscore" → "_". */
function spokenEmailPart(segment: string): string {
	return segment
		.replace(/\s*\b(?:dot|point|period)\b\s*/g, '.')
		.replace(/\s*\bunderscore\b\s*/g, '_')
		.replace(/\s*\b(?:dash|hyphen|minus)\b\s*/g, '-')
		.replace(/\s*\bplus\b\s*/g, '+');
}

/**
 * "rafi at gmail dot com" → "rafi@gmail.com".
 *
 * Splits on the LAST spoken "at" rather than the first, so a lead-in that
 * happens to contain one ("you can reach me at rafi at gmail dot com") still
 * resolves to the address and not to "youcanreachme@…". The local part is then
 * the last whitespace-separated token before the split and the domain the first
 * after it, which is what bounds the damage when surrounding chatter runs on.
 */
function spokenEmail(text: string): string | undefined {
	const lowered = text.toLowerCase();
	const separators = [...lowered.matchAll(/\b(?:at the rate|at)\b/g)];
	const last = separators[separators.length - 1];
	if (!last || last.index === undefined) return undefined;

	const local = spokenEmailPart(lowered.slice(0, last.index)).trim().split(/\s+/).pop();
	const domain = spokenEmailPart(lowered.slice(last.index + last[0].length)).trim().split(/\s+/).shift();
	if (!local || !domain) return undefined;

	const candidate = `${local}@${domain}`.replace(/^[^\w]+/, '').replace(/[^\w]+$/, '');
	return /^[\w.+-]+@[\w-]+\.[a-z]{2,24}$/.test(candidate) ? candidate : undefined;
}

/**
 * The contact fields a question is asking the caller for.
 *
 * Deliberately narrow on the two ambiguous words. "number" only counts as a
 * phone when nothing qualifies it as a booking/order/reference number, and
 * "name" is dropped when it belongs to a business or a thing ("name of the
 * dish") rather than to the caller.
 */
export function fieldsRequestedIn(question: string | null | undefined): Set<ContactField> {
	const fields = new Set<ContactField>();
	if (!question) return fields;
	const q = question.toLowerCase();

	if (/\be-?mail\b/.test(q)) fields.add('email');

	if (/\b(?:phone|mobile|cell|cellphone|telephone|whatsapp)\b/.test(q)) {
		fields.add('phone');
	} else if (/\bnumbers?\b/.test(q) && !/\b(?:booking|order|reference|room|flight|invoice|ticket|account|card|table|house|unit|tracking|confirmation)\s+numbers?\b/.test(q)) {
		fields.add('phone');
	}

	if (/\bnames?\b/.test(q) && !/\b(?:business|company|hotel|restaurant|shop|brand|product|pet|street|user|dish|item)\s+names?\b/.test(q) && !/\bnames?\s+of\b/.test(q)) {
		fields.add('name');
	}

	return fields;
}

/** Politeness wrapped around a bare spoken answer — "sure, it's Rafi". */
const ANSWER_LEAD_IN = /^(?:(?:yes|yeah|yep|sure|ok|okay|hi|hello|hey|uh|um|er|so|well|right|alright|sorry|certainly|absolutely|of course|it is|it's|its)\b[\s,.!?-]*)+/i;
const ANSWER_TRAILER = /[\s,.!?-]*\b(?:please|thanks|thank you|speaking|here)\b[\s,.!?-]*$/i;

/** A bare spoken answer read as a name, or undefined when it does not read as one. */
function nameFromSpokenAnswer(answer: string): string | undefined {
	const stripped = answer.replace(ANSWER_LEAD_IN, '').replace(ANSWER_TRAILER, '').trim();
	if (looksLikeName(stripped)) return stripped.replace(/^[-:\s]+|[.,;:\s]+$/g, '');
	// "Rafi, five five six six…" — the name is the first segment of a longer answer.
	for (const segment of stripped.split(/[,\n;|/]+/)) {
		if (looksLikeName(segment)) return segment.trim().replace(/^[-:\s]+|[.,;:\s]+$/g, '');
	}
	return undefined;
}

/**
 * Extract contact details from ONE spoken turn, read against the question that
 * prompted it (null when unknown — an older embedded widget does not send one,
 * in which case this degrades to the typed path plus spoken-number handling).
 *
 * The typed extractor runs first and wins: an answer phrased explicitly ("my
 * name is Rafi, my number is 3070 4706") needs no help. The voice-specific
 * passes only ever FILL what it left empty.
 */
export function extractVoicedContactDetails(answer: string, question?: string | null): ExtractedContactDetails {
	const text = answer ?? '';
	const details: ExtractedContactDetails = { ...extractVolunteeredContactDetails(text) };
	const asked = fieldsRequestedIn(question);

	// A caller who says the word licenses the read even when the question is
	// unknown — "my mobile is nine seven four…" is unambiguous on its own.
	if (!details.phone && (asked.has('phone') || /\b(?:phone|mobile|cell|whatsapp|numbers?)\b/i.test(text))) {
		const phone = spokenPhone(text);
		if (phone) details.phone = phone;
	}

	if (!details.email && (asked.has('email') || /\be-?mail\b/i.test(text))) {
		const email = spokenEmail(text);
		if (email) details.email = email;
	}

	// A bare name has no signal of its own, so this one needs the question.
	if (!details.name && asked.has('name')) {
		const name = nameFromSpokenAnswer(text);
		if (name) details.name = name;
	}

	return details;
}
