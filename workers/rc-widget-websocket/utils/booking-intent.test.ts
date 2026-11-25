/**
 * Booking-intent prefilter.
 *
 * Run: node --experimental-strip-types utils/booking-intent.test.ts
 *
 * The asymmetry worth pinning: a false POSITIVE is cheap (the endpoint finds no
 * matching resource and the turn falls through to a normal answer), a false
 * NEGATIVE costs a booking the customer wanted. So the phrase list leans
 * inclusive — except around appointments the customer ALREADY has, where
 * offering three new slots in reply to "cancel my appointment" is worse than
 * not noticing at all. That exclusion is the part most likely to regress if
 * somebody later adds a keyword carelessly, so it gets the most cases here.
 */
import assert from 'node:assert/strict';

import { detectBookingIntent, detectManageAction, detectManageIntent } from './booking-intent.ts';

let passed = 0;
function check(name: string, fn: () => void) {
	fn();
	passed++;
	console.log(`  ✓ ${name}`);
}

console.log('booking intent');

/* ── the gate ────────────────────────────────────────────────────────────── */

check('a business without booking never even scans the text', () => {
	// The overwhelming majority of tenants. This is the branch that keeps the
	// feature free for them.
	assert.equal(detectBookingIntent('can I book an appointment?', false).wantsBooking, false);
	assert.equal(detectBookingIntent('احجز موعد', false).wantsBooking, false);
});

/* ── positives ───────────────────────────────────────────────────────────── */

check('plain booking requests are caught', () => {
	for (const message of [
		'can I book an appointment?',
		'I need an appointment',
		'do you have any availability this week',
		'what slots are free on Monday?',
		'I want to see a doctor',
		'when can I come in',
		'id like to schedule a consultation',
	]) {
		assert.equal(detectBookingIntent(message, true).wantsBooking, true, message);
	}
});

check('Arabic booking requests are caught', () => {
	// Gulf-region customer base: an English-only list silently fails them.
	assert.equal(detectBookingIntent('احجز موعد من فضلك', true).wantsBooking, true);
	assert.equal(detectBookingIntent('هل يوجد موعد متاح غدا', true).wantsBooking, true);
});

check('punctuation and case do not defeat the match', () => {
	assert.equal(detectBookingIntent('BOOK!!!', true).wantsBooking, true);
	assert.equal(detectBookingIntent('Appointment?', true).wantsBooking, true);
});

/* ── the exclusion that matters most ─────────────────────────────────────── */

check('an EXISTING appointment is support, not a booking request', () => {
	// Each of these contains a booking keyword and must still be refused —
	// answering them with a list of new times is the worst outcome this
	// feature can produce.
	for (const message of [
		'I need to cancel my appointment',
		'what time was my appointment?',
		'can you confirm my booking',
		'I booked yesterday but got no email',
		'I have an appointment on Tuesday, can I move it',
		'ألغي موعدي',
	]) {
		assert.equal(detectBookingIntent(message, true).wantsBooking, false, message);
	}
});

/* ── negatives ───────────────────────────────────────────────────────────── */

check('ordinary questions do not trigger booking', () => {
	for (const message of [
		'what are your opening hours?',
		'where are you located',
		'how much does a filling cost',
		'do you accept insurance?',
		'thanks!',
	]) {
		assert.equal(detectBookingIntent(message, true).wantsBooking, false, message);
	}
});

check('a long message is not scanned', () => {
	// Past a few hundred characters the customer is telling a story that happens
	// to contain the word "appointment", not asking for one.
	const essay = `${'my situation is complicated. '.repeat(20)} appointment`;
	assert.ok(essay.length > 400);
	assert.equal(detectBookingIntent(essay, true).wantsBooking, false);
});

check('empty and whitespace input are safe', () => {
	assert.equal(detectBookingIntent('', true).wantsBooking, false);
	assert.equal(detectBookingIntent('   ', true).wantsBooking, false);
});

/* ── specialty hint ──────────────────────────────────────────────────────── */

check('a named specialty becomes a hint', () => {
	assert.equal(detectBookingIntent('book me with an ENT', true).specialtyHint, 'ENT');
	assert.equal(detectBookingIntent('I need a dentist appointment', true).specialtyHint, 'Dentistry');
	assert.equal(detectBookingIntent('appointment for my child', true).specialtyHint, 'Paediatrics');
	assert.equal(detectBookingIntent('my ear hurts, can I book', true).specialtyHint, 'ENT');
});

check('a short token hiding inside another word does not mislead', () => {
	// "dentist" CONTAINS "ent". Plain substring matching hinted this as ENT,
	// which is why the matcher uses word boundaries.
	assert.equal(detectBookingIntent('I need a dentist appointment', true).specialtyHint, 'Dentistry');
	assert.equal(detectBookingIntent('book a dental check', true).specialtyHint, 'Dentistry');
	// …and "early" contains "ear".
	assert.equal(detectBookingIntent('can I book early tomorrow', true).specialtyHint, null);
});

check('no specialty named means offer everyone', () => {
	// null, not a guess: the endpoint then returns every bookable person rather
	// than silently narrowing to one the customer never asked for.
	assert.equal(detectBookingIntent('can I book an appointment?', true).specialtyHint, null);
});

check('needing or wanting to see a specialty is a request', () => {
	assert.equal(detectBookingIntent('I need to see the ortho, do you have anything?', true).wantsBooking, true);
	assert.equal(detectBookingIntent('I need to see the ortho, do you have anything?', true).specialtyHint, 'Orthopaedics');
	assert.equal(detectBookingIntent('I want a dermatologist', true).wantsBooking, true);
	assert.equal(detectBookingIntent('what does an ENT do?', true).wantsBooking, false);
	assert.equal(detectBookingIntent('checkup for my teeth', true).wantsBooking, true);
});

check('a day plus an availability ask is a request; opening hours are not', () => {
	assert.equal(detectBookingIntent('Do you have anything for Tuesday?', true).wantsBooking, true);
	assert.equal(detectBookingIntent('Can you check for friday please?', true).wantsBooking, true);
	assert.equal(detectBookingIntent('anything tomorrow?', true).wantsBooking, true);
	assert.equal(detectBookingIntent('are you open on Friday?', true).wantsBooking, false);
	assert.equal(detectBookingIntent('I was there on Monday', true).wantsBooking, false);
});

check('cancelling or moving an existing booking is a manage intent', () => {
	assert.equal(detectManageIntent('I have an appointment for today at 8:00 pm. Can you please reschdule that for me?'), 'reschedule');
	assert.equal(detectManageIntent('can you move my booking to friday'), 'reschedule');
	assert.equal(detectManageIntent('cancel my appointment please'), 'cancel');
	assert.equal(detectManageIntent("I can't make my appointment tomorrow"), 'cancel');
	assert.equal(detectManageIntent('ألغي موعدي'), 'cancel');
	assert.equal(detectManageIntent('can I book an appointment?'), null);
	assert.equal(detectManageIntent('what is your cancellation policy?'), null);
});

check('asking about an existing booking is a check', () => {
	assert.equal(detectManageIntent('I have a booking for today at 11:00 am can you please check?'), 'check');
	assert.equal(detectManageIntent('what time was my appointment?'), 'check');
	assert.equal(detectManageIntent('is my booking confirmed?'), 'check');
	assert.equal(detectManageIntent('when is my appointment'), 'check');
	assert.equal(detectManageIntent('do I have a booking?'), 'check');
	assert.equal(detectManageIntent('متى موعدي؟'), 'check');
	// A change beats a check.
	assert.equal(detectManageIntent('can you check my booking and move it to friday'), 'reschedule');
	assert.equal(detectManageIntent('check my booking and cancel it'), 'cancel');
	// Not about THEIR booking.
	assert.equal(detectManageIntent('can you check for friday please?'), null);
	assert.equal(detectManageIntent('I have a booking for today, where do I park?'), null);
});

check('a booking named by what it is ("a demo booked") is the customer\'s own', () => {
	assert.equal(detectManageIntent('I have a demo booked for tomorrow at 10:00 am, I want to change that'), 'reschedule');
	assert.equal(detectManageIntent("I've got a session booked on Monday, can you cancel it?"), 'cancel');
	assert.equal(detectManageIntent('we have a demo booking on thursday, can you check it'), 'check');
	assert.equal(detectBookingIntent('I have a demo booked, where is your office?', true).wantsBooking, false);
	assert.equal(detectBookingIntent('Can I book a demo?', true).wantsBooking, true);
	assert.equal(detectBookingIntent('Do you have anything for next week?', true).wantsBooking, true);
});

check('show / see / list and typos still read as a look-up, never a new booking', () => {
	assert.equal(detectManageIntent('show me my bookings'), 'check');
	assert.equal(detectManageIntent('show me the bookngs'), 'check');
	assert.equal(detectManageIntent('can you show me my booking details?'), 'check');
	assert.equal(detectManageIntent('what bookings do I have?'), 'check');
	assert.equal(detectManageIntent('can I see my apointment'), 'check');
	assert.equal(detectManageIntent('list my bokings'), 'check');
	// The verb is untouched: these are still new-booking requests.
	assert.equal(detectBookingIntent('book for an appoinment', true).wantsBooking, true);
	assert.equal(detectBookingIntent('can I book?', true).wantsBooking, true);
	assert.equal(detectManageIntent('can I book?'), null);
});

check('once a booking is on screen, a bare verb is enough', () => {
	assert.equal(detectManageAction('move it to friday'), 'reschedule');
	assert.equal(detectManageAction('can I change the time?'), 'reschedule');
	assert.equal(detectManageAction('cancel please'), 'cancel');
	assert.equal(detectManageAction('great, thanks'), null);
});

console.log(`\n${passed} booking-intent checks passed`);
