/**
 * The conversational half of chat booking: what the AI says when it offers
 * times, how the customer's reply is read back into one of them, and what is
 * remembered between turns.
 *
 * ── Deliberately no model in the loop
 *
 * Every string the customer sees here is composed, not generated, and every
 * instant that reaches the dashboard is one the dashboard itself handed out.
 * The customer says "2" or "3pm" and the reply is matched against the offered
 * list; nothing ever parses "next Tuesday-ish" into a time. That is what makes
 * it impossible for the AI to promise a slot the clinic does not have — the
 * model never sees a calendar, it only relays a list, and the endpoints
 * re-derive everything before a hold is written.
 *
 * ── State
 *
 * One small record per conversation in Durable Object storage
 * (DO_STORAGE_KEYS.bookingFlow):
 *
 *   offered  the numbered list is on screen; waiting for a pick
 *   held     a slot is held; waiting for the customer's name and phone
 *
 * Both carry a timestamp so a list left on screen for an hour is not honoured
 * against a calendar that has moved on, and a hold that lapsed is not confirmed
 * against — the dashboard would refuse both anyway; the checks here just keep
 * the conversation coherent.
 *
 * Dependency-free so it can be unit-tested with
 * `node --experimental-strip-types utils/booking-flow.test.ts`.
 */

import type { OfferedResource } from './booking-client';

/** One line of the numbered list, with everything needed to hold it later. */
export type OfferedOption = {
	/** 1-based, as printed. */
	index: number;
	resourceId: string;
	resourceName: string;
	specialty: string | null;
	timezone: string;
	startsAt: string;
	endsAt: string;
	/** What was printed, e.g. "Mon 21 Sep, 3:00 PM". Matched against replies. */
	label: string;
};

/** An existing booking the customer is cancelling or moving. */
export type ManagedAppointment = {
	appointmentId: string;
	resourceId: string;
	resourceName: string;
	specialty: string | null;
	timezone: string;
	startsAt: string;
	label: string;
};

/** What the customer wants done with an existing booking. */
export type ManageAction = 'cancel' | 'reschedule';
/** ManageAction, or just looking the booking up ("can you check my booking?"). */
export type LookupAction = ManageAction | 'check';

export type BookingFlowState =
	| {
			stage: 'offered';
			teamId: string;
			offeredAt: number;
			options: OfferedOption[];
			/** Every start already shown in this conversation, so "other times?" pages forward. */
			shown: string[];
			specialtyHint: string | null;
			/** Set when the pick MOVES this booking instead of holding a new one. */
			rescheduleOf?: ManagedAppointment | null;
	  }
	/** "Which one?" — the customer has several upcoming bookings. */
	| {
			stage: 'manage_pick';
			teamId: string;
			offeredAt: number;
			action: ManageAction;
			items: ManagedAppointment[];
	  }
	/** No booking matched; waiting for the phone or email they booked with. */
	| {
			stage: 'manage_lookup';
			teamId: string;
			offeredAt: number;
			action: LookupAction;
			asked: number;
	  }
	/** "Next week" with no day: asked which day, waiting for the answer. */
	| {
			stage: 'day_ask';
			teamId: string;
			offeredAt: number;
			week: { weekOffset: number; label: string };
			specialtyHint: string | null;
			/** Set when the times being looked for are to MOVE this booking. */
			rescheduleOf?: ManagedAppointment | null;
	  }
	/** The customer's bookings are on screen after a check; they may move or cancel one next. */
	| {
			stage: 'manage_shown';
			teamId: string;
			offeredAt: number;
			items: ManagedAppointment[];
	  }
	/**
	 * Moving a booking: the new time is picked, and the customer has been shown
	 * "1 — cancel the old one, 2 — book the new one". Waiting for yes. Nothing
	 * has changed yet; the old booking is only cancelled once they agree.
	 */
	| {
			stage: 'reschedule_confirm';
			teamId: string;
			offeredAt: number;
			from: ManagedAppointment;
			to: OfferedOption;
			/** Carried from the offer so "other times?" here still pages forward. */
			shown: string[];
			specialtyHint: string | null;
	  }
	/** "Cancel Mon 21 Sep, 8:00 PM?" — waiting for yes. */
	| {
			stage: 'cancel_confirm';
			teamId: string;
			offeredAt: number;
			item: ManagedAppointment;
	  }
	| {
			stage: 'held';
			teamId: string;
			heldAt: number;
			appointmentId: string;
			option: OfferedOption;
			holdExpiresAt: string;
			/** Carried from the offer so "other times?" after a hold still pages forward. */
			shown: string[];
			specialtyHint: string | null;
			/** How many times the details question has been asked. */
			detailsAsked: number;
			/** Details captured so far, when the customer gives them one at a time. */
			patientName: string | null;
			patientPhone: string | null;
			patientEmail: string | null;
	  };

/** A list older than this is not acted on — the customer is re-offered. */
export const OFFER_TTL_MS = 30 * 60_000;

/** Slots printed per person, and in total. A chat message is not a calendar. */
export const OPTIONS_PER_RESOURCE = 4;
export const OPTIONS_TOTAL = 8;

/** How many times to ask for name + phone before handing over to a person. */
export const MAX_DETAILS_ASKS = 3;

export const DETAILS_QUESTION = 'To confirm the appointment, could you give me your full name and phone number?';

/* ─────────────────────────── Formatting ─────────────────────────── */

const DAY_FORMAT_OPTIONS: Intl.DateTimeFormatOptions = { weekday: 'short', day: 'numeric', month: 'short' };
const TIME_FORMAT_OPTIONS: Intl.DateTimeFormatOptions = { hour: 'numeric', minute: '2-digit', hour12: true };

function formatDay(iso: string, timezone: string): string {
	// Assembled from parts rather than taken as one string: en-US prints
	// "Mon, Sep 21", en-GB prints "Mon 21 Sept" (with the four-letter month), and
	// the ICU build differs between Node and workerd. The parts are stable; the
	// order is ours.
	const parts = new Intl.DateTimeFormat('en-US', { ...DAY_FORMAT_OPTIONS, timeZone: timezone }).formatToParts(new Date(iso));
	const get = (type: Intl.DateTimeFormatPartTypes) => parts.find((part) => part.type === type)?.value ?? '';
	return `${get('weekday')} ${get('day')} ${get('month')}`;
}

function formatTime(iso: string, timezone: string): string {
	// en-US gives "3:00 PM"; en-GB would give "3:00 pm". The uppercase form is
	// what the parser below normalises against either way.
	return new Intl.DateTimeFormat('en-US', { ...TIME_FORMAT_OPTIONS, timeZone: timezone }).format(new Date(iso)).replace(/\u202f/g, ' ');
}

export function formatSlotLabel(iso: string, timezone: string): string {
	return `${formatDay(iso, timezone)}, ${formatTime(iso, timezone)}`;
}

/**
 * Turn the dashboard's answer into the numbered options to print, skipping
 * anything already shown in this conversation so "any other times?" moves
 * forward instead of repeating the list.
 */
export function buildOptions(resources: OfferedResource[], alreadyShown: string[] = []): OfferedOption[] {
	const shown = new Set(alreadyShown);
	const options: OfferedOption[] = [];

	for (const resource of resources) {
		let taken = 0;
		for (const slot of resource.slots) {
			if (options.length >= OPTIONS_TOTAL) break;
			if (taken >= OPTIONS_PER_RESOURCE) break;
			if (shown.has(slot.startsAt)) continue;
			options.push({
				index: options.length + 1,
				resourceId: resource.resourceId,
				resourceName: resource.displayName,
				specialty: resource.specialty,
				timezone: resource.timezone,
				startsAt: slot.startsAt,
				endsAt: slot.endsAt,
				label: formatSlotLabel(slot.startsAt, resource.timezone),
			});
			taken++;
		}
	}

	return options;
}

function personLine(option: OfferedOption): string {
	return option.specialty ? `${option.resourceName} (${option.specialty})` : option.resourceName;
}

/** The message that lists the times. */
export function buildOfferMessage(options: OfferedOption[], paging: boolean, heading?: string | null): string {
	const lines: string[] = [];
	lines.push(heading ?? (paging ? 'Here are some more times:' : 'Here are the next available times:'));

	let currentResource: string | null = null;
	const multiplePeople = new Set(options.map((option) => option.resourceId)).size > 1;
	for (const option of options) {
		if (multiplePeople && option.resourceId !== currentResource) {
			currentResource = option.resourceId;
			lines.push('', `**${personLine(option)}**`);
		}
		// Bold number, not "1." — the widget renders markdown, where "1." becomes
		// an <ol> whose numbers the stylesheet reset then hides, leaving a list
		// with nothing to reply with.
		lines.push(`**${option.index}**: ${option.label}`);
	}

	if (!multiplePeople && options.length > 0) {
		lines.splice(1, 0, `With ${personLine(options[0])}:`);
	}

	lines.push('', "Reply with the number of the time you'd like, or ask for other times.");
	return lines.join('\n');
}

export function buildHeldMessage(option: OfferedOption): string {
	return `I've reserved ${option.label} with ${personLine(option)} for you for the next few minutes. ${DETAILS_QUESTION}`;
}

export function buildConfirmedMessage(option: OfferedOption, details: { name: string | null; phone: string | null }): string {
	const who = details.name ? ` for ${details.name}` : '';
	const contact = details.phone ? ` We'll use ${details.phone} if we need to reach you.` : '';
	return `You're booked${who}: ${option.label} with ${personLine(option)}.${contact} See you then!`;
}

export function buildReleasedMessage(): string {
	return "No problem, I've released that time. Let me know if you'd like to book another.";
}

export function buildNoMoreTimesMessage(): string {
	return "Those are all the times I can offer at the moment. If none of them suit, please contact us directly and we'll find something.";
}

/* ─────────────────────────── Reading replies ─────────────────────────── */

function normalise(text: string): string {
	return (
		text
			.toLowerCase()
			// "3.00pm" and "3:00pm" are the same time; keep the separator only
			// between digits so it survives to the time matcher, and drop every
			// other bit of punctuation.
			.replace(/(\d)\.(\d)/g, '$1:$2')
			.replace(/[!?.,;'"()[\]{}]/g, ' ')
			.replace(/:(?!\d)/g, ' ')
			.replace(/(?<!\d):/g, ' ')
			.replace(/\s+/g, ' ')
			.trim()
	);
}

/** "2", "option 2", "number two", "the 2nd one", "#2". */
const ORDINAL_WORDS: Record<string, number> = {
	one: 1,
	first: 1,
	'1st': 1,
	two: 2,
	second: 2,
	'2nd': 2,
	three: 3,
	third: 3,
	'3rd': 3,
	four: 4,
	fourth: 4,
	'4th': 4,
	five: 5,
	fifth: 5,
	'5th': 5,
	six: 6,
	sixth: 6,
	'6th': 6,
	seven: 7,
	seventh: 7,
	'7th': 7,
	eight: 8,
	eighth: 8,
	'8th': 8,
};

const CHOICE_FILLER = new Set([
	'i', 'd', 'll', 's', 'id', 'would', 'like', 'want', 'take', 'prefer', 'choose', 'pick', 'go', 'with', "let's", 'lets', 'do', 'book', 'me',
	'option', 'number', 'the', 'slot', 'time', 'no', 'please', 'pls', 'thanks', 'thank', 'you', 'works', 'is', 'fine', 'good', 'for',
	'ok', 'okay', 'yes', 'yeah', 'sure', 'that', 'this', 'in', 'at', 'on', 'a', 'an', 'appointment', 'and', 'then',
	'ممكن', 'رقم', 'اختار', 'الخيار',
]);

function pickByNumber(text: string, count: number): number | null {
	// Once the usual wrapping words are dropped, a choice is a single token: a
	// number or an ordinal. Anything else left over ("2 people", "3pm") means
	// the number was not a choice.
	const tokens = text
		.replace(/#/g, ' ')
		.split(' ')
		.filter((token) => token && !CHOICE_FILLER.has(token));
	// "the second one": the trailing "one" is a pronoun, not the number 1.
	if (tokens.length === 2 && tokens[1] === 'one') tokens.pop();
	if (tokens.length !== 1) return null;

	const token = tokens[0];
	if (/^\d{1,2}$/.test(token)) {
		const n = Number(token);
		return n >= 1 && n <= count ? n : null;
	}

	const word = ORDINAL_WORDS[token];
	return word && word <= count ? word : null;
}

/** Every way a customer might type the option's time: "3:00 pm", "3pm", "15:00", "3 pm". */
function timeForms(option: OfferedOption): string[] {
	const time = formatTime(option.startsAt, option.timezone).toLowerCase(); // "3:00 pm"
	const [hm, ampm] = time.split(' ');
	const [h, m] = hm.split(':');
	const hour12 = Number(h);
	const hour24 = ampm === 'pm' ? (hour12 % 12) + 12 : hour12 % 12;
	const forms = [`${hm} ${ampm}`, `${hm}${ampm}`, `${String(hour24).padStart(2, '0')}:${m}`, `${hour24}:${m}`];
	if (m === '00') forms.push(`${hour12} ${ampm}`, `${hour12}${ampm}`);
	return forms;
}

function dayForms(option: OfferedOption): string[] {
	const day = formatDay(option.startsAt, option.timezone).toLowerCase(); // "mon 21 sep"
	const [weekday, dayNumber, month] = day.split(' ');
	const longWeekday: Record<string, string> = {
		mon: 'monday',
		tue: 'tuesday',
		wed: 'wednesday',
		thu: 'thursday',
		fri: 'friday',
		sat: 'saturday',
		sun: 'sunday',
	};
	return [weekday, longWeekday[weekday] ?? weekday, `${dayNumber} ${month}`, `${month} ${dayNumber}`, `${dayNumber}${ordinalSuffix(Number(dayNumber))} ${month}`];
}

function ordinalSuffix(n: number): string {
	if (n % 100 >= 11 && n % 100 <= 13) return 'th';
	return ['th', 'st', 'nd', 'rd'][n % 10] ?? 'th';
}

function containsForm(text: string, forms: string[]): boolean {
	return forms.some((form) => new RegExp(`(^|\\s)${form.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}($|\\s)`).test(text));
}

/**
 * Which offered option the customer picked, or null when the reply does not
 * unambiguously name one. A number wins; failing that, a time (optionally
 * qualified by a day) that matches exactly one option.
 */
export function pickOption(message: string, options: OfferedOption[]): OfferedOption | null {
	if (options.length === 0) return null;
	const text = normalise(message);
	if (!text) return null;

	const byNumber = pickByNumber(text, options.length);
	if (byNumber) return options[byNumber - 1] ?? null;

	// Normalise "3.00pm" / "3:00pm" / "15.00" into the forms above.
	const timeText = text;

	const byTime = options.filter((option) => containsForm(timeText, timeForms(option)));
	if (byTime.length === 1) return byTime[0];
	if (byTime.length > 1) {
		const byDay = byTime.filter((option) => containsForm(timeText, dayForms(option)));
		if (byDay.length === 1) return byDay[0];
		// Same time offered on several days and no day named: ambiguous.
		return null;
	}

	// A day alone, when only one option falls on it ("Tuesday works").
	const byDayOnly = options.filter((option) => containsForm(timeText, dayForms(option)));
	if (byDayOnly.length === 1) return byDayOnly[0];

	return null;
}

const DECLINE_PATTERNS = [
	// A bare "no" is only a decline when it IS the message — "no idea, which is
	// best?" is a question.
	/^(?:no|nope|nah)(?:\s+(?:thanks|thank you|please|ta))?\s*$/,
	/^(?:not now|no thanks|no thank you|never ?mind|forget it|leave it|cancel|cancel that|cancel it|stop|not interested|don'?t book|do not book)\b/,
	/\b(?:never ?mind|forget it|not (?:any ?more|now)|changed my mind|don'?t (?:want|need) (?:it|that|to book)|cancel (?:that|it|the booking|the hold|the reservation))\b/,
	// \b does not know Arabic letters, so the boundary is spelled out.
	/^(?:لا|كلا|الغاء|إلغاء|ألغي)(?:\s|$)/u,
];

/* ─────────────────────────── Day requests ─────────────────────────── */

/** "Anything on Tuesday?" → the day, as the dashboard resolves it (clinic zone). */
/**
 * A day (or week) the customer asked about. `weekOffset` 1 = next week, weeks
 * starting on Sunday (the working week of the Gulf businesses this serves):
 *   { weekday }              the next such day, today included ("Tuesday")
 *   { weekday, weekOffset }  that day in that week ("Monday next week")
 *   { dayOffset }            today / tomorrow / the day after
 *   { weekOffset }           the whole week ("next week"), no day chosen yet
 */
export type RequestedDay =
	| { weekday: number; label: string; weekOffset?: number }
	| { dayOffset: number; label: string }
	| { weekOffset: number; label: string };

const WEEKDAY_NAMES: Array<{ index: number; label: string; forms: string[] }> = [
	{ index: 0, label: 'Sunday', forms: ['sunday', 'sun', 'الأحد', 'الاحد'] },
	{ index: 1, label: 'Monday', forms: ['monday', 'mon', 'الاثنين', 'الإثنين'] },
	{ index: 2, label: 'Tuesday', forms: ['tuesday', 'tue', 'tues', 'الثلاثاء'] },
	{ index: 3, label: 'Wednesday', forms: ['wednesday', 'wed', 'الأربعاء', 'الاربعاء'] },
	{ index: 4, label: 'Thursday', forms: ['thursday', 'thu', 'thur', 'thurs', 'الخميس'] },
	{ index: 5, label: 'Friday', forms: ['friday', 'fri', 'الجمعة'] },
	{ index: 6, label: 'Saturday', forms: ['saturday', 'sat', 'السبت'] },
];

/**
 * The day named in the message, or null. Only days that need no calendar
 * arithmetic here ("Tuesday", "tomorrow"): which instant that is depends on
 * the clinic's zone, so the dashboard resolves it. A date like "22 Sep" is
 * left to pickOption, which matches it against the times already offered.
 */
export function parseRequestedDay(message: string): RequestedDay | null {
	const text = normalise(message);
	if (!text || text.length > 200) return null;

	// "Next week", alone or with a day ("Monday next week", "next week on Thu").
	if (/(^|\s)(?:next week|the week after|following week|الأسبوع القادم|الاسبوع القادم|الأسبوع الجاي|الاسبوع الجاي)(\s|$)/u.test(text)) {
		const day = WEEKDAY_NAMES.find((candidate) => candidate.forms.some((form) => new RegExp(`(^|\\s)${form}(\\s|$)`, 'u').test(text)));
		return day ? { weekday: day.index, weekOffset: 1, label: `${day.label} next week` } : { weekOffset: 1, label: 'next week' };
	}

	if (/(^|\s)(?:day after tomorrow|بعد غد)(\s|$)/u.test(text)) return { dayOffset: 2, label: 'the day after tomorrow' };
	if (/(^|\s)(?:tomorrow|tmrw|tmr|غدا|غداً|بكرة|بكره)(\s|$)/u.test(text)) return { dayOffset: 1, label: 'tomorrow' };
	if (/(^|\s)(?:today|tonight|اليوم)(\s|$)/u.test(text)) return { dayOffset: 0, label: 'today' };

	for (const day of WEEKDAY_NAMES) {
		if (day.forms.some((form) => new RegExp(`(^|\\s)${form}(\\s|$)`, 'u').test(text))) {
			return { weekday: day.index, label: day.label };
		}
	}
	return null;
}

/** A whole week with no day in it ("next week"): ask which day before offering. */
export function isWeekOnly(day: RequestedDay): day is { weekOffset: number; label: string } {
	return !('weekday' in day) && !('dayOffset' in day);
}

/** "for tomorrow" / "for Monday" / "for next week" — list headings. */
export function dayForPhrase(day: RequestedDay): string {
	return isWeekOnly(day) ? day.label : `for ${day.label}`;
}

/** "tomorrow" / "on Monday" / "next week" — "I don't have anything free …". */
export function dayOnPhrase(day: RequestedDay): string {
	if ('weekday' in day) return `on ${day.label}`;
	return day.label;
}

/** "Which day next week?" answered with "any" / "first available" / "doesn't matter". */
export function wantsAnyDay(message: string): boolean {
	const text = normalise(message);
	if (!text || text.length > 120) return false;
	return /(^|\s)(?:any|anyday|anytime|whichever|whatever|earliest|soonest|first available|first one|doesn ?t matter|does not matter|no preference|either|أي يوم|اي يوم|أي وقت|اي وقت)(\s|$)/u.test(text);
}

/** "Next week" with no day: ask which one rather than guessing. */
export function buildDayQuestion(week: { label: string }): string {
	return `Sure. Which day ${week.label} suits you? You can also say "any day" and I'll show you the first available times.`;
}

/**
 * The message is asking whether a time is free, as opposed to merely
 * mentioning a day ("I was there on Monday"). Opening-hours questions are
 * excluded on purpose: "are you open on Friday?" wants hours, not a list of
 * appointment slots.
 */
export function asksForAvailability(message: string): boolean {
	const text = normalise(message);
	if (!text) return false;
	if (/(^|\s)(?:open|opening|hours|closed|close)(\s|$)/.test(text)) return false;
	return /(^|\s)(?:anything|any|available|availability|free|slot|slots|time|times|check|book|booking|appointment|come|see|get in|fit me|squeeze|possible|متاح|موعد|فاضي)(\s|$)/u.test(
		text,
	);
}

/** The customer is backing out of the booking they were in the middle of. */
export function isDecline(message: string): boolean {
	const text = normalise(message);
	if (!text || text.length > 120) return false;
	return DECLINE_PATTERNS.some((pattern) => pattern.test(text));
}

const MORE_TIMES_PATTERNS = [
	/\b(?:other|more|different|another|later|earlier|next|alternative)\b.*\b(?:times?|slots?|days?|dates?|options?|appointments?|availability)\b/,
	/\b(?:anything|something) (?:else|later|earlier|sooner)\b/,
	/\b(?:none of (?:these|those|them)|don'?t (?:suit|work))\b/,
	/\b(?:tomorrow|next week|weekend|morning|afternoon|evening)\b/,
	/(?:^|\s)(?:مواعيد|وقت) (?:اخر|آخر|ثاني|أخرى|اخرى)(?:\s|$)/u,
];

/** The customer wants to see different times rather than one of these. */
export function wantsOtherTimes(message: string): boolean {
	const text = normalise(message);
	if (!text || text.length > 200) return false;
	return MORE_TIMES_PATTERNS.some((pattern) => pattern.test(text));
}

const AFFIRM_PATTERNS = [/^(?:yes|yeah|yep|yup|sure|ok|okay|confirm|confirmed|go ahead|please do|that'?s (?:right|correct)|correct|book it|do it|نعم|اي|أيوه|تمام|اكد|أكد)(?:\s|$)/u];

/** A bare "yes" — used when the customer's details are already on file. */
export function isAffirmation(message: string): boolean {
	const text = normalise(message);
	if (!text || text.length > 60) return false;
	return AFFIRM_PATTERNS.some((pattern) => pattern.test(text));
}

/** Enough to confirm: a name and a way to reach the patient. */
export function hasRequiredDetails(details: { name: string | null; phone: string | null; email: string | null }): boolean {
	return Boolean(details.name && (details.phone || details.email));
}

/** What to ask for next, naming only what is still missing. */
export function buildMissingDetailsQuestion(details: { name: string | null; phone: string | null; email: string | null }): string {
	const missing: string[] = [];
	if (!details.name) missing.push('your full name');
	if (!details.phone && !details.email) missing.push('a phone number');
	if (missing.length === 0) return DETAILS_QUESTION;
	return `Thanks. Could I also have ${missing.join(' and ')} to complete the booking?`;
}

/** The offer (or question) has gone stale on screen. */
export function isOfferStale(state: Extract<BookingFlowState, { offeredAt: number }>, now = Date.now()): boolean {
	return now - state.offeredAt > OFFER_TTL_MS;
}

export function toManagedAppointment(item: {
	appointmentId: string;
	resourceId: string;
	resourceName: string;
	specialty: string | null;
	timezone: string;
	startsAt: string;
}): ManagedAppointment {
	return { ...item, label: formatSlotLabel(item.startsAt, item.timezone) };
}

function managedLine(item: ManagedAppointment): string {
	return `${item.label} with ${item.specialty ? `${item.resourceName} (${item.specialty})` : item.resourceName}`;
}

export function buildManagePickMessage(action: ManageAction, items: ManagedAppointment[]): string {
	const lines = [`You have ${items.length} upcoming bookings. Which one would you like to ${action === 'cancel' ? 'cancel' : 'move'}?`];
	items.forEach((item, index) => lines.push(`**${index + 1}**: ${managedLine(item)}`));
	lines.push('', 'Reply with the number.');
	return lines.join('\n');
}

/** Which listed booking the customer picked (number or its time), or null. */
export function pickManaged(message: string, items: ManagedAppointment[]): ManagedAppointment | null {
	const asOptions: OfferedOption[] = items.map((item, index) => ({
		index: index + 1,
		resourceId: item.resourceId,
		resourceName: item.resourceName,
		specialty: item.specialty,
		timezone: item.timezone,
		startsAt: item.startsAt,
		endsAt: item.startsAt,
		label: item.label,
	}));
	const picked = pickOption(message, asOptions);
	return picked ? (items[picked.index - 1] ?? null) : null;
}

export function buildCancelConfirmMessage(item: ManagedAppointment): string {
	return `Cancel your booking on ${managedLine(item)}? Reply "yes" to cancel it, or "no" to keep it.`;
}

export function buildCancelledMessage(item: ManagedAppointment): string {
	return `Done. Your booking on ${item.label} with ${item.resourceName} has been cancelled. Let me know if you'd like to book another time.`;
}

export function buildKeptMessage(item: ManagedAppointment): string {
	return `No problem. Your booking on ${item.label} with ${item.resourceName} stays as it is.`;
}

/**
 * Before a booking is moved, both halves of the change are spelled out: the
 * booking that will be cancelled (1) and the one that will replace it (2).
 * A move is a cancellation the customer did not type, so it is never done
 * without them seeing that line first.
 */
export function buildRescheduleConfirmMessage(from: ManagedAppointment, to: OfferedOption): string {
	return [
		'Please confirm the change:',
		`**1**: Cancel your booking on ${managedLine(from)}`,
		`**2**: Book ${to.label} with ${personLine(to)}`,
		'',
		'Reply "yes" to confirm both, or "no" to keep your current booking.',
	].join('\n');
}

export function buildRescheduledMessage(from: ManagedAppointment, to: OfferedOption): string {
	return `Done. Your booking on ${from.label} has been cancelled, and you're now booked for ${to.label} with ${to.resourceName}. See you then!`;
}

const LOOKUP_PURPOSE: Record<LookupAction, string> = { cancel: 'cancel it', reschedule: 'move it', check: 'look it up' };

/**
 * No booking matched. `retry` is the second and later ask, after details the
 * customer gave did not match either. Only the phone or email is matched on; the
 * name is asked for because it is what the customer expects to be asked, and it
 * helps the team if this ends with a handover.
 */
export function buildLookupQuestion(action: LookupAction, retry = false): string {
	return retry
		? `I couldn't find a booking under those details. Could you double-check the phone number or email address the booking was made with?`
		: `I couldn't find an upcoming booking for you. Could you give me the name and phone number (or email address) the booking was made under, so I can ${LOOKUP_PURPOSE[action]}?`;
}

/** The answer to "can you check my booking?", ending in what they can do next. */
export function buildBookingDetailsMessage(items: ManagedAppointment[]): string {
	if (items.length === 1) {
		return `You're booked for ${managedLine(items[0])}. Would you like to keep it, move it to another time, or cancel it?`;
	}
	const lines = [`You have ${items.length} upcoming bookings:`];
	items.forEach((item, index) => lines.push(`**${index + 1}**: ${managedLine(item)}`));
	lines.push('', 'If you would like to move or cancel one, tell me which.');
	return lines.join('\n');
}

/** The customer is happy with the booking they were shown. */
export function buildKeptAllMessage(items: ManagedAppointment[]): string {
	return items.length === 1 ? `Great, your booking on ${items[0].label} stays as it is. See you then!` : 'Great, nothing has been changed.';
}

/** The hold's clock has run out (the dashboard would refuse the confirm). */
export function isHoldLapsed(state: Extract<BookingFlowState, { stage: 'held' }>, now = Date.now()): boolean {
	const expires = new Date(state.holdExpiresAt).getTime();
	return Number.isNaN(expires) ? false : now >= expires;
}
