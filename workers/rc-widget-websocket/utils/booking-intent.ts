/**
 * "Is this customer trying to book something?" — the trigger for fetching real
 * appointment slots instead of answering from the knowledge base.
 *
 * DELIBERATELY NOT AN LLM CALL, for the same reason ./closing-intent is not:
 * this runs inline on the customer's own turn, so it has to be free and
 * instant. It is a PREFILTER, not a classifier — its only job is to decide
 * whether the far more expensive question ("which doctor, when") is worth
 * asking at all.
 *
 * ── Why a false positive is cheap here
 *
 * A wrong "yes" does not book anything. The dashboard's /api/internal/booking
 * endpoints re-derive everything: the business gate, which people are
 * bookable, which slots exist. A restaurant visitor who says "I'd like to book
 * a table" reaches an endpoint that returns no matching resource, and the turn
 * falls through to the ordinary answer path. So this list is allowed to be
 * generous where a classifier would need to be careful.
 *
 * The reverse — a false NEGATIVE — costs a booking the customer wanted, which
 * is why the phrase list leans inclusive and the caller is expected to fall
 * back to the normal AI answer rather than to silence.
 *
 * ── What it must NOT match
 *
 * Talking ABOUT an existing appointment is not a request for a new one.
 * "I need to cancel my appointment" and "what time was my appointment?" are
 * support questions, and offering somebody three new slots in reply to them is
 * worse than not noticing at all.
 *
 * Dependency-free so it can be unit-tested with
 * `node --experimental-strip-types utils/booking-intent.test.ts`.
 */

import { asksForAvailability, parseRequestedDay } from './booking-flow.ts';

/** A message longer than this is a story, not a booking request. */
const MAX_INTENT_LENGTH = 400;

/**
 * Phrases that mean "I want an appointment".
 *
 * Arabic is included because the current customer base is Gulf-region and a
 * visitor typing "احجز" gets no value from an English-only list. These are
 * substring matches on a normalised string, so they catch inflections without
 * needing a stemmer.
 */
const BOOKING_PHRASES = [
	'book',
	'booking',
	'appointment',
	'appointments',
	'schedule',
	'reschedule',
	'available',
	'availability',
	'free slot',
	'slot',
	// 'opening' (singular) is deliberately ABSENT: "what are your opening
	// hours?" is one of the commonest questions a clinic gets and is not a
	// booking request. The plural reads as "her next openings" and is safe.
	'openings',
	'see the doctor',
	'see a doctor',
	'come in',
	'visit',
	'consultation',
	'consult',
	'checkup',
	'check-up',
	'check up',
	'see dr',
	'see doctor',
	'earliest',
	'when can i come',
	'can i come',
	// Arabic: book / appointment / available
	'احجز',
	'حجز',
	'موعد',
	'مواعيد',
	'متاح',
];

/**
 * Markers that this is about an appointment the customer ALREADY has.
 *
 * Checked first and absolutely. "Cancel my appointment" contains "appointment"
 * and would otherwise sail through — and answering it with a list of new times
 * is the single most annoying thing this feature could do.
 */
const EXISTING_APPOINTMENT_MARKERS = [
	'cancel my',
	'cancel the',
	'cancel our',
	'my appointment',
	'my booking',
	'our appointment',
	'i booked',
	'i have an appointment',
	'i have a booking',
	'already booked',
	'confirm my',
	'ألغي',
	'إلغاء',
	'موعدي',
];

/**
 * "Cancel my appointment" / "can you move my booking to Friday" / "I have a
 * booking at 11, can you check?": the customer has a booking and wants it
 * changed or looked up. Read separately from detectBookingIntent, which
 * deliberately treats an existing appointment as support — this is the half of
 * support the flow can do itself. `cancel` is checked first (a customer who
 * says "cancel and rebook" wants the cancel to happen), then `reschedule`, and
 * `check` last: "can you check and move it?" is a move.
 */
export type ManageIntent = 'cancel' | 'reschedule' | 'check' | null;

// normalise() turns "can't" into "can t", so the contractions are listed that way.
const CANCEL_VERBS = ['cancel', 'cancell', 'can t make', 'cant make', 'cannot make', 'won t make', 'wont make', 'will not make', 'not coming', 'ألغي', 'الغي', 'إلغاء', 'الغاء'];
const RESCHEDULE_VERBS = [
	'reschedule',
	'reschedul',
	'reshedule',
	'reschdule',
	'move',
	'change',
	'postpone',
	'push back',
	'bring forward',
	'different time',
	'another time',
	'another day',
	'different day',
	'later time',
	'earlier time',
	'shift',
	'تأجيل',
	'أجل',
	'تغيير',
	'غير موعدي',
];
// Asking to SEE the booking. Substring matches, so each is specific enough
// not to hide inside an unrelated word ("confirm" also covers "confirmed").
const CHECK_VERBS = [
	'check',
	'show',
	'see',
	'view',
	'list',
	'tell me',
	'what are',
	'any booking',
	'any appointment',
	'confirm',
	'verify',
	'look up',
	'lookup',
	'look it up',
	'when is',
	'when s',
	'what time',
	'what day',
	'which day',
	'details',
	'still on',
	'still booked',
	'status',
	'remind',
	'do i have',
	'did i book',
	'have i booked',
	'تأكيد',
	'تحقق',
	'متى',
	'تفاصيل',
];
const OWN_BOOKING_MARKERS = [
	'my appointment',
	'my booking',
	'my slot',
	'my reservation',
	'our appointment',
	'the appointment',
	'the booking',
	'appointment i',
	'booking i',
	'i booked',
	'i have an appointment',
	'i have a booking',
	'i have an appt',
	'appointment for',
	'do i have a booking',
	'do i have an appointment',
	'did i book',
	'have i booked',
	'my demo',
	'my session',
	'my visit',
	'my consultation',
	'my meeting',
	'موعدي',
	'حجزي',
];

/**
 * "I have a demo booked", "we've got a session booked", "I have a demo
 * booking": the customer names what they booked, which a fixed phrase list
 * cannot enumerate. normalise() turns "I've" into "i ve".
 */
const OWN_BOOKING_PATTERNS = [
	/(?:^|\s)(?:i|we) (?:have got|ve got|already have|have|ve|had|made|got) (?:a|an|my|our|the)(?: [a-z]+){0,2} booked(?:\s|$)/,
	/(?:^|\s)(?:i|we) (?:have got|ve got|have|ve|had|made|got) (?:a|an|my|our)(?: [a-z]+)? (?:booking|appointment|reservation)(?:\s|$)/,
	// "what bookings do I have?", "which appointments have I got?"
	/(?:^|\s)(?:bookings?|appointments?|reservations?) (?:do|have|did) (?:i|we)(?:\s|$)/,
];

/** The message is about a booking the customer already HAS. */
function mentionsOwnBooking(text: string): boolean {
	return containsAny(text, OWN_BOOKING_MARKERS) || OWN_BOOKING_PATTERNS.some((pattern) => pattern.test(text));
}

export function detectManageIntent(message: string): ManageIntent {
	if (!message || message.length > MAX_INTENT_LENGTH) return null;
	const text = normalise(message);
	if (!text) return null;

	// It must be about THEIR booking. "Can I cancel?" alone could be a policy
	// question; "cancel my appointment" is a request.
	if (!mentionsOwnBooking(text)) return null;

	if (containsAny(text, CANCEL_VERBS)) return 'cancel';
	if (containsAny(text, RESCHEDULE_VERBS)) return 'reschedule';
	if (containsAny(text, CHECK_VERBS)) return 'check';
	return null;
}

/**
 * The reply once the customer's booking is on screen ("You're booked for …
 * Would you like to keep it, move it or cancel it?"). The booking is already
 * established, so "move it to Friday" or "cancel please" is enough — no
 * "my booking" marker needed, which is what detectManageIntent requires.
 */
export function detectManageAction(message: string): 'cancel' | 'reschedule' | null {
	if (!message || message.length > MAX_INTENT_LENGTH) return null;
	const text = normalise(message);
	if (!text) return null;
	if (containsAny(text, CANCEL_VERBS)) return 'cancel';
	if (containsAny(text, RESCHEDULE_VERBS)) return 'reschedule';
	return null;
}

/** What the caller learned, so it can decide how hard to work on the turn. */
export type BookingIntent = {
	/** Whether the turn looks like a request for a NEW appointment. */
	wantsBooking: boolean;
	/**
	 * A specialty or person the customer named, when one is obvious from the
	 * text. Only ever a HINT — the endpoint matches it loosely and ignores it
	 * when nothing fits, so a wrong guess costs nothing.
	 */
	specialtyHint: string | null;
};

const NO_INTENT: BookingIntent = { wantsBooking: false, specialtyHint: null };

/**
 * Specialties worth spotting in free text. Deliberately short: this is a hint
 * to narrow an offer, not a medical taxonomy, and anything missing simply
 * means the customer is offered every bookable person instead.
 *
 * Matched on WORD BOUNDARIES, not as substrings, because the short tokens here
 * hide inside unrelated words. "dentist" contains "ent", so plain substring
 * matching hinted a dental request as ENT — caught by the tests below, and the
 * reason this is a regex rather than `includes`.
 *
 *   prefixes  match from the start of a word: "derma" finds "dermatology".
 *   words     must be the whole word: "ear" must not fire on "early", which a
 *             customer asking to be seen early would otherwise trip.
 */
const SPECIALTY_HINTS: Array<{ hint: string; prefixes: string[]; words: string[] }> = [
	{ hint: 'ENT', prefixes: ['أنف', 'أذن'], words: ['ent', 'ear', 'ears', 'nose', 'throat'] },
	{ hint: 'Dentistry', prefixes: ['dentist', 'dental', 'أسنان'], words: ['tooth', 'teeth'] },
	{ hint: 'Dermatology', prefixes: ['derma', 'جلدية'], words: ['skin'] },
	{ hint: 'Paediatrics', prefixes: ['paediatric', 'pediatric', 'أطفال'], words: ['child', 'children', 'kid', 'kids'] },
	{ hint: 'Cardiology', prefixes: ['cardio', 'قلب'], words: ['heart'] },
	{ hint: 'Orthopaedics', prefixes: ['ortho', 'عظام'], words: ['bone', 'bones', 'joint', 'joints', 'knee', 'back pain'] },
	{ hint: 'Ophthalmology', prefixes: ['optometr', 'ophthal', 'عيون'], words: ['eye', 'eyes'] },
];

/**
 * Order matters where two entries could both match. "dentist" is checked
 * before ENT's "ear"/"nose" could ever be reached for the same text, and
 * Dentistry is listed first among the collision-prone pairs for that reason —
 * belt and braces alongside the word-boundary matching.
 */
function escapeRegex(value: string): string {
	return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function matchesPrefix(text: string, prefix: string): boolean {
	return new RegExp(`(^|\\s)${escapeRegex(prefix)}`, 'u').test(text);
}

function matchesWord(text: string, word: string): boolean {
	return new RegExp(`(^|\\s)${escapeRegex(word)}($|\\s)`, 'u').test(text);
}

/**
 * Normalise for matching: lowercase, collapse whitespace, strip the punctuation
 * that would otherwise break a substring test ("book?" vs "book").
 *
 * Arabic is left alone beyond whitespace and case — stripping its diacritics
 * would need a proper normaliser, and the phrases above are chosen to match
 * without one.
 */
/**
 * Common misspellings of the two nouns everything here keys on, folded onto
 * the real word so "show me the bookngs" is not read as "book" (a NEW
 * booking) and "my apointment" still reads as the customer's own.
 * "book" / "books" are left alone: they are the verb.
 */
function fixTypos(text: string): string {
	return text
		.split(' ')
		.map((word) => {
			if (/^bo{1,2}k(?:ing|ng|ig|in|kng|kin)(s?)$/.test(word) && !/^book(?:ing)?s?$/.test(word)) {
				return word.endsWith('s') ? 'bookings' : 'booking';
			}
			if (/^ap{1,2}o[a-z]{3,8}nt(s?)$/.test(word) && !/^appointments?$/.test(word)) {
				return word.endsWith('s') ? 'appointments' : 'appointment';
			}
			return word;
		})
		.join(' ');
}

function normalise(text: string): string {
	return fixTypos(
		text
			.toLowerCase()
			.replace(/[!?.,;:'"()[\]{}]/g, ' ')
			.replace(/\s+/g, ' ')
			.trim(),
	);
}

function containsAny(haystack: string, needles: string[]): boolean {
	return needles.some((needle) => haystack.includes(needle));
}

/**
 * Decide whether a customer turn is asking to book.
 *
 * @param message the customer's raw text
 * @param bookingAvailable whether this business can take bookings at all. The
 *   caller passes what it already knows (teams.is_booking_enabled plus whether
 *   any bookable person exists); when it is false this returns immediately, so
 *   the overwhelming majority of tenants — who will never enable booking — pay
 *   nothing at all for this feature, not even a string scan.
 */
export function detectBookingIntent(message: string, bookingAvailable: boolean): BookingIntent {
	if (!bookingAvailable) return NO_INTENT;
	if (!message) return NO_INTENT;
	if (message.length > MAX_INTENT_LENGTH) return NO_INTENT;

	const text = normalise(message);
	if (!text) return NO_INTENT;

	// An existing appointment beats everything: this is support, not booking.
	if (containsAny(text, EXISTING_APPOINTMENT_MARKERS) || OWN_BOOKING_PATTERNS.some((pattern) => pattern.test(text))) return NO_INTENT;

	const specialtyHint = detectSpecialty(text);
	if (containsAny(text, BOOKING_PHRASES)) {
		return { wantsBooking: true, specialtyHint };
	}

	// "I need to see the ortho, do you have anything?" names a specialty and
	// asks for it without any of the phrases above. Wanting/needing/seeing a
	// specialty IS asking for an appointment with one; a plain mention
	// ("what does an ENT do?") is not.
	if (specialtyHint && SPECIALTY_REQUEST_VERBS.test(text)) {
		return { wantsBooking: true, specialtyHint };
	}

	// "Anything for Tuesday?", "can you check for Friday?" — a day plus an
	// availability ask is a request for a time on that day. The day itself is
	// read again by the flow (parseRequestedDay) when it builds the offer.
	if (parseRequestedDay(message) && asksForAvailability(message)) {
		return { wantsBooking: true, specialtyHint };
	}

	return NO_INTENT;
}

/** With a specialty in the message, these turn a mention into a request. */
const SPECIALTY_REQUEST_VERBS = /(^|\s)(?:see|need|want|looking for|get in|come in|anything|any time|any times|have anything)(\s|$)/;

function detectSpecialty(normalisedText: string): string | null {
	for (const { hint, prefixes, words } of SPECIALTY_HINTS) {
		if (prefixes.some((prefix) => matchesPrefix(normalisedText, prefix))) return hint;
		if (words.some((word) => matchesWord(normalisedText, word))) return hint;
	}
	return null;
}
