/**
 * Chat booking: offer formatting and reading the customer's pick.
 *
 * Run: node --experimental-strip-types utils/booking-flow.test.ts
 *
 * The pick parser is the part that matters: a wrong read here holds a time the
 * customer did not ask for, and a missed read leaves them repeating themselves.
 * Times are checked against the label the customer actually saw.
 */
import assert from 'node:assert/strict';

import {
	buildBookingDetailsMessage,
	buildDayQuestion,
	dayForPhrase,
	dayOnPhrase,
	isWeekOnly,
	wantsAnyDay,
	buildKeptAllMessage,
	buildLookupQuestion,
	buildRescheduleConfirmMessage,
	buildRescheduledMessage,
	toManagedAppointment,
	buildMissingDetailsQuestion,
	buildOfferMessage,
	buildOptions,
	hasRequiredDetails,
	isAffirmation,
	isDecline,
	isHoldLapsed,
	isOfferStale,
	parseRequestedDay,
	asksForAvailability,
	pickOption,
	wantsOtherTimes,
	OPTIONS_PER_RESOURCE,
	OPTIONS_TOTAL,
} from './booking-flow.ts';
import type { OfferedResource } from './booking-client.ts';

let passed = 0;
function check(name: string, fn: () => void) {
	fn();
	passed++;
	console.log(`ok - ${name}`);
}

// Asia/Qatar is UTC+3 with no DST: 12:00Z is 3:00 PM.
const amjad: OfferedResource = {
	resourceId: 'r-amjad',
	displayName: 'Dr Amjad',
	specialty: 'Ortho',
	timezone: 'Asia/Qatar',
	slots: [
		{ startsAt: '2026-09-21T12:00:00.000Z', endsAt: '2026-09-21T12:30:00.000Z' },
		{ startsAt: '2026-09-21T12:30:00.000Z', endsAt: '2026-09-21T13:00:00.000Z' },
		{ startsAt: '2026-09-22T06:00:00.000Z', endsAt: '2026-09-22T06:30:00.000Z' },
		{ startsAt: '2026-09-22T12:00:00.000Z', endsAt: '2026-09-22T12:30:00.000Z' },
		{ startsAt: '2026-09-23T12:00:00.000Z', endsAt: '2026-09-23T12:30:00.000Z' },
	],
};

const options = buildOptions([amjad]);

check('labels are printed in the clinic zone', () => {
	assert.equal(options[0].label, 'Mon 21 Sep, 3:00 PM');
	assert.equal(options[2].label, 'Tue 22 Sep, 9:00 AM');
});

check('at most OPTIONS_PER_RESOURCE per person and OPTIONS_TOTAL overall', () => {
	assert.equal(options.length, OPTIONS_PER_RESOURCE);
	const many = Array.from({ length: 5 }, (_, i) => ({ ...amjad, resourceId: `r${i}`, displayName: `Dr ${i}` }));
	assert.equal(buildOptions(many).length, OPTIONS_TOTAL);
});

check('already-shown starts are skipped so "other times" pages forward', () => {
	const next = buildOptions([amjad], options.map((o) => o.startsAt));
	assert.equal(next.length, 1);
	assert.equal(next[0].index, 1);
	assert.equal(next[0].startsAt, '2026-09-23T12:00:00.000Z');
});

check('the offer message numbers the options and names the person once', () => {
	const text = buildOfferMessage(options, false);
	assert.match(text, /With Dr Amjad \(Ortho\):/);
	assert.match(text, /\*\*1\*\*: Mon 21 Sep, 3:00 PM/);
	assert.match(text, /\*\*4\*\*: Tue 22 Sep, 3:00 PM/);
	assert.doesNotMatch(text, /\*\*Dr Amjad/);
});

check('two people are printed as headed groups', () => {
	const two = buildOptions([amjad, { ...amjad, resourceId: 'r-b', displayName: 'Dr Bee', specialty: null }]);
	const text = buildOfferMessage(two, false);
	assert.match(text, /\*\*Dr Amjad \(Ortho\)\*\*/);
	assert.match(text, /\*\*Dr Bee\*\*/);
	assert.match(text, /\*\*8\*\*: /);
});

check('a bare number picks that option', () => {
	assert.equal(pickOption('2', options)?.index, 2);
	assert.equal(pickOption('#3', options)?.index, 3);
	assert.equal(pickOption('option 1 please', options)?.index, 1);
	assert.equal(pickOption("I'd like number 4", options)?.index, 4);
	assert.equal(pickOption('the second one', options)?.index, 2);
	assert.equal(pickOption('3rd', options)?.index, 3);
	assert.equal(pickOption('ok 2 thanks', options)?.index, 2);
});

check('a number outside the list is not a pick', () => {
	assert.equal(pickOption('9', options), null);
	assert.equal(pickOption('0', options), null);
});

check('a number that is not a choice is left alone', () => {
	assert.equal(pickOption('2 people', options), null);
	assert.equal(pickOption('my number is 55667788', options), null);
});

check('a time picks the option when it is unambiguous', () => {
	assert.equal(pickOption('9am', options)?.index, 3);
	assert.equal(pickOption('9:00 AM works', options)?.index, 3);
	assert.equal(pickOption('3:30pm please', options)?.index, 2);
	assert.equal(pickOption('15:30', options)?.index, 2);
	assert.equal(pickOption('3.30 pm', options)?.index, 2);
});

check('a time offered on two days needs the day', () => {
	assert.equal(pickOption('3pm', options), null);
	assert.equal(pickOption('3pm on Tuesday', options)?.index, 4);
	assert.equal(pickOption('Monday 3pm', options)?.index, 1);
	assert.equal(pickOption('22 Sep at 3pm', options)?.index, 4);
});

check('a day alone picks when only one option is on it', () => {
	assert.equal(pickOption('Wednesday', buildOptions([amjad], [])), null); // nothing on Wed in the first page
	const onlyTue = buildOptions([{ ...amjad, slots: [amjad.slots[0], amjad.slots[2]] }]);
	assert.equal(pickOption('tuesday is fine', onlyTue)?.index, 2);
});

check('unrelated text is not a pick', () => {
	assert.equal(pickOption('how much does it cost?', options), null);
	assert.equal(pickOption('', options), null);
});

check('declines are recognised, questions are not', () => {
	for (const text of ['no thanks', 'never mind', 'cancel that', 'Forget it', 'لا شكرا']) {
		assert.equal(isDecline(text), true, text);
	}
	for (const text of ['2', 'is there parking?', 'no idea, which is best?']) {
		assert.equal(isDecline(text), false, text);
	}
});

check('asking for other times is recognised', () => {
	for (const text of ['any other times?', 'do you have anything later', 'none of these work', 'tomorrow?', 'more options']) {
		assert.equal(wantsOtherTimes(text), true, text);
	}
	assert.equal(wantsOtherTimes('2'), false);
	assert.equal(wantsOtherTimes('my name is Sara'), false);
});

check('a bare yes is an affirmation', () => {
	assert.equal(isAffirmation('yes please'), true);
	assert.equal(isAffirmation('confirm'), true);
	assert.equal(isAffirmation('yes but can I change the time'), true);
	assert.equal(isAffirmation('what time?'), false);
});

check('details are complete with a name and a phone or email', () => {
	assert.equal(hasRequiredDetails({ name: 'Sara', phone: '+97455667788', email: null }), true);
	assert.equal(hasRequiredDetails({ name: 'Sara', phone: null, email: 's@x.com' }), true);
	assert.equal(hasRequiredDetails({ name: 'Sara', phone: null, email: null }), false);
	assert.equal(hasRequiredDetails({ name: null, phone: '+97455667788', email: null }), false);
	assert.match(buildMissingDetailsQuestion({ name: 'Sara', phone: null, email: null }), /a phone number/);
	assert.match(buildMissingDetailsQuestion({ name: null, phone: '1', email: null }), /your full name/);
});

check('stale offers and lapsed holds are detected', () => {
	const now = Date.parse('2026-09-21T12:00:00Z');
	assert.equal(isOfferStale({ stage: 'offered', teamId: 't', offeredAt: now - 31 * 60_000, options, shown: [], specialtyHint: null }, now), true);
	assert.equal(isOfferStale({ stage: 'offered', teamId: 't', offeredAt: now - 60_000, options, shown: [], specialtyHint: null }, now), false);
	const held = {
		stage: 'held' as const,
		teamId: 't',
		heldAt: now,
		appointmentId: 'a',
		option: options[0],
		holdExpiresAt: '2026-09-21T12:10:00Z',
		shown: [],
		specialtyHint: null,
		detailsAsked: 0,
		patientName: null,
		patientPhone: null,
		patientEmail: null,
	};
	assert.equal(isHoldLapsed(held, now), false);
	assert.equal(isHoldLapsed(held, now + 11 * 60_000), true);
});

check('a requested day is read as a weekday or an offset', () => {
	assert.deepEqual(parseRequestedDay('Do you have anything for Tuesday?'), { weekday: 2, label: 'Tuesday' });
	assert.deepEqual(parseRequestedDay('check for friday please'), { weekday: 5, label: 'Friday' });
	assert.deepEqual(parseRequestedDay('anything tomorrow?'), { dayOffset: 1, label: 'tomorrow' });
	assert.deepEqual(parseRequestedDay('today?'), { dayOffset: 0, label: 'today' });
	assert.deepEqual(parseRequestedDay('هل يوجد موعد الخميس'), { weekday: 4, label: 'Thursday' });
	assert.equal(parseRequestedDay('2'), null);
	assert.equal(parseRequestedDay('sundae please'), null);
});

check('availability asks are told apart from opening-hours questions', () => {
	assert.equal(asksForAvailability('anything for tuesday?'), true);
	assert.equal(asksForAvailability('can you check for friday'), true);
	assert.equal(asksForAvailability('are you open on friday?'), false);
	assert.equal(asksForAvailability('what are your hours on monday'), false);
});

check('a looked-up booking is shown with what can be done next', () => {
	const item = toManagedAppointment({
		appointmentId: 'a1',
		resourceId: 'r1',
		resourceName: 'Wasim Mukadam',
		specialty: 'ReplyCleverly Demo',
		timezone: 'Asia/Qatar',
		startsAt: '2026-09-23T08:00:00.000Z',
	});
	const one = buildBookingDetailsMessage([item]);
	assert.match(one, /^You're booked for Wed 23 Sep, 11:00 AM with Wasim Mukadam \(ReplyCleverly Demo\)\./);
	assert.match(one, /keep it, move it to another time, or cancel it\?$/);

	const two = buildBookingDetailsMessage([item, { ...item, appointmentId: 'a2', label: 'Thu 24 Sep, 9:00 AM' }]);
	assert.match(two, /^You have 2 upcoming bookings:/);
	assert.match(two, /\*\*2\*\*: Thu 24 Sep, 9:00 AM/);

	assert.match(buildKeptAllMessage([item]), /Wed 23 Sep, 11:00 AM stays as it is/);
});

check('next week is a week, and a day in it is that day next week', () => {
	assert.deepEqual(parseRequestedDay('Do you have anything for next week?'), { weekOffset: 1, label: 'next week' });
	assert.deepEqual(parseRequestedDay('monday next week please'), { weekday: 1, weekOffset: 1, label: 'Monday next week' });
	assert.deepEqual(parseRequestedDay('الأسبوع القادم'), { weekOffset: 1, label: 'next week' });
	// "next Monday" stays the coming Monday.
	assert.deepEqual(parseRequestedDay('next monday'), { weekday: 1, label: 'Monday' });
	assert.equal(isWeekOnly({ weekOffset: 1, label: 'next week' }), true);
	assert.equal(isWeekOnly({ weekday: 1, weekOffset: 1, label: 'Monday next week' }), false);
});

check('day phrases read as English in headings and prefaces', () => {
	assert.equal(`Here are the available times ${dayForPhrase({ dayOffset: 1, label: 'tomorrow' })}:`, 'Here are the available times for tomorrow:');
	assert.equal(`Here are the available times ${dayForPhrase({ weekday: 1, label: 'Monday' })}:`, 'Here are the available times for Monday:');
	assert.equal(`Here are the available times ${dayForPhrase({ weekOffset: 1, label: 'next week' })}:`, 'Here are the available times next week:');
	assert.equal(`I don't have anything free ${dayOnPhrase({ weekday: 1, weekOffset: 1, label: 'Monday next week' })}.`, "I don't have anything free on Monday next week.");
	assert.equal(`I don't have anything free ${dayOnPhrase({ dayOffset: 1, label: 'tomorrow' })}.`, "I don't have anything free tomorrow.");
	assert.match(buildDayQuestion({ label: 'next week' }), /^Sure\. Which day next week suits you\?/);
});

check('"any day" answers the which-day question', () => {
	assert.equal(wantsAnyDay('any day'), true);
	assert.equal(wantsAnyDay("doesn't matter"), true);
	assert.equal(wantsAnyDay('first available please'), true);
	assert.equal(wantsAnyDay('monday'), false);
});

check('the lookup question asks for name and number, then to double-check', () => {
	assert.match(buildLookupQuestion('check'), /name and phone number .* so I can look it up\?$/);
	assert.match(buildLookupQuestion('reschedule'), /so I can move it\?$/);
	assert.match(buildLookupQuestion('check', true), /double-check/);
});

check('moving a booking spells out the cancel (1) and the new booking (2) before anything changes', () => {
	const from = toManagedAppointment({
		appointmentId: 'a1',
		resourceId: 'r1',
		resourceName: 'Wasim Mukadam',
		specialty: 'ReplyCleverly Demo',
		timezone: 'Asia/Qatar',
		startsAt: '2026-09-24T10:00:00.000Z',
	});
	const to = {
		index: 2,
		resourceId: 'r1',
		resourceName: 'Wasim Mukadam',
		specialty: 'ReplyCleverly Demo',
		timezone: 'Asia/Qatar',
		startsAt: '2026-09-28T07:30:00.000Z',
		endsAt: '2026-09-28T08:00:00.000Z',
		label: 'Mon 28 Sep, 10:30 AM',
	};
	const lines = buildRescheduleConfirmMessage(from, to).split('\n');
	assert.equal(lines[1], '**1**: Cancel your booking on Thu 24 Sep, 1:00 PM with Wasim Mukadam (ReplyCleverly Demo)');
	assert.equal(lines[2], '**2**: Book Mon 28 Sep, 10:30 AM with Wasim Mukadam (ReplyCleverly Demo)');
	assert.match(lines.at(-1) ?? '', /"yes" to confirm both, or "no" to keep your current booking/);
	assert.match(buildRescheduledMessage(from, to), /Thu 24 Sep, 1:00 PM has been cancelled, and you're now booked for Mon 28 Sep, 10:30 AM/);
});

console.log(`\n${passed} booking-flow checks passed`);
