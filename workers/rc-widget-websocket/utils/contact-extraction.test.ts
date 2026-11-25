/**
 * Tests for contact extraction, with the emphasis on the VOICE path — a spoken
 * answer read against the question that prompted it. No test framework is
 * configured, so this runs directly on Node's type stripping:
 *
 *     node --experimental-strip-types utils/contact-extraction.test.ts
 *     npm test            (from workers/rc-widget-websocket)
 *
 * Exits non-zero on the first failed assertion.
 */
import assert from 'node:assert/strict';

import { extractVoicedContactDetails, extractVolunteeredContactDetails, fieldsRequestedIn } from './contact-extraction.ts';

let passed = 0;
function check(name: string, fn: () => void) {
	fn();
	passed++;
	console.log(`  ✓ ${name}`);
}

const NAME_Q = 'Sure, I can help with that. May I have your name please?';
const PHONE_Q = 'Thanks Rafi. And what is the best mobile number to reach you on?';
const EMAIL_Q = 'Could I also take your email address?';

console.log('\nquestion classification');
check('recognises a name question', () => {
	assert.deepEqual([...fieldsRequestedIn(NAME_Q)], ['name']);
});
check('recognises a mobile question', () => {
	assert.deepEqual([...fieldsRequestedIn(PHONE_Q)], ['phone']);
});
check('recognises an email question', () => {
	assert.deepEqual([...fieldsRequestedIn(EMAIL_Q)], ['email']);
});
check('bare "your number" counts as a phone question', () => {
	assert.ok(fieldsRequestedIn('And your number?').has('phone'));
});
check('a booking number is not a phone question', () => {
	assert.ok(!fieldsRequestedIn('Can you give me your booking number?').has('phone'));
});
check('a business name is not a name question', () => {
	assert.ok(!fieldsRequestedIn('What is the company name?').has('name'));
});
check('"name of the dish" is not a name question', () => {
	assert.ok(!fieldsRequestedIn('What is the name of the dish?').has('name'));
});
check('no question ⇒ no fields', () => {
	assert.equal(fieldsRequestedIn(null).size, 0);
	assert.equal(fieldsRequestedIn(undefined).size, 0);
	assert.equal(fieldsRequestedIn('').size, 0);
});

console.log('\nthe reported bug: a bare spoken name');
check('"Rafi" after a name question is captured', () => {
	assert.equal(extractVoicedContactDetails('Rafi', NAME_Q).name, 'Rafi');
});
check('politeness around the answer is stripped', () => {
	assert.equal(extractVoicedContactDetails("Sure, it's Rafi Mukadam", NAME_Q).name, 'Rafi Mukadam');
	assert.equal(extractVoicedContactDetails('Yeah, Rafi please', NAME_Q).name, 'Rafi');
});
check('the same answer WITHOUT a name question is not read as a name', () => {
	assert.equal(extractVoicedContactDetails('Rafi', null).name, undefined);
	assert.equal(extractVoicedContactDetails('Rafi', PHONE_Q).name, undefined);
});
check('ordinary chatter after a name question is still rejected', () => {
	assert.equal(extractVoicedContactDetails('yes please', NAME_Q).name, undefined);
	assert.equal(extractVoicedContactDetails('I want to book a table', NAME_Q).name, undefined);
});

console.log('\nthe reported bug: a spoken mobile number');
check('digits spoken as words are captured', () => {
	assert.equal(extractVoicedContactDetails('three zero seven zero four seven zero six', PHONE_Q).phone, '30704706');
});
check('"double"/"triple" are expanded', () => {
	// 5, 5, double-6, 7, triple-8
	assert.equal(extractVoicedContactDetails('five five double six seven triple eight', PHONE_Q).phone, '55667888');
});
check('an international prefix is kept', () => {
	assert.equal(extractVoicedContactDetails('plus nine seven four three zero seven zero four seven zero six', PHONE_Q).phone, '+97430704706');
});
check('hesitation inside the number does not split it', () => {
	assert.equal(extractVoicedContactDetails('three zero seven zero uh four seven zero six', PHONE_Q).phone, '30704706');
});
check('a transcript that already has digits still works', () => {
	assert.equal(extractVoicedContactDetails('3070 4706', PHONE_Q).phone, '30704706');
});
check('trailing chatter is not swallowed into the number', () => {
	assert.equal(extractVoicedContactDetails('five five six six seven seven eight eight then call me back', PHONE_Q).phone, '55667788');
});
check('a short spoken count is not a phone number', () => {
	assert.equal(extractVoicedContactDetails('two', PHONE_Q).phone, undefined);
	assert.equal(extractVoicedContactDetails('I have two questions', null).phone, undefined);
});
check('an unprompted "my mobile is …" is captured without a question', () => {
	assert.equal(extractVoicedContactDetails('my mobile is three zero seven zero four seven zero six', null).phone, '30704706');
});

console.log('\nspoken email');
check('"rafi at gmail dot com" resolves', () => {
	assert.equal(extractVoicedContactDetails('rafi at gmail dot com', EMAIL_Q).email, 'rafi@gmail.com');
});
check('a lead-in containing "at" does not become the local part', () => {
	assert.equal(extractVoicedContactDetails('you can reach me at rafi at gmail dot com', EMAIL_Q).email, 'rafi@gmail.com');
});
check('spoken dots in the local part resolve', () => {
	assert.equal(extractVoicedContactDetails('rafi dot mukadam at gmail dot com', EMAIL_Q).email, 'rafi.mukadam@gmail.com');
});
check('a normally typed address still wins', () => {
	assert.equal(extractVoicedContactDetails('rafi@gmail.com', EMAIL_Q).email, 'rafi@gmail.com');
});
check('chatter that is not an address yields nothing', () => {
	assert.equal(extractVoicedContactDetails('I will be at the office tomorrow', EMAIL_Q).email, undefined);
});

console.log('\nmixed answers');
check('one question asking for both is fully captured', () => {
	const out = extractVoicedContactDetails('Rafi, five five six six seven seven eight eight', 'Can I take your name and mobile number?');
	assert.equal(out.name, 'Rafi');
	assert.equal(out.phone, '55667788');
});
check('a digit run nobody asked for is NOT read as a phone', () => {
	// Deliberate: unprompted digits are as likely to be a booking reference as a
	// phone number, and a wrong phone is worse than a missed one.
	const out = extractVoicedContactDetails('Rafi, five five six six seven seven eight eight', NAME_Q);
	assert.equal(out.name, 'Rafi');
	assert.equal(out.phone, undefined);
});
check('explicit typed phrasing is unaffected by the voice path', () => {
	const out = extractVoicedContactDetails('my name is Rafi and my number is 30704706', null);
	assert.equal(out.name, 'Rafi');
	assert.equal(out.phone, '30704706');
});

console.log('\ntyped path');
check('lead-in phrasing still works', () => {
	assert.equal(extractVolunteeredContactDetails('my name is Rafi').name, 'Rafi');
	assert.equal(extractVolunteeredContactDetails("I'm Rafi Mukadam").name, 'Rafi Mukadam');
});
check('a name followed by another clause is truncated, not dropped', () => {
	assert.equal(extractVolunteeredContactDetails('my name is Rafi and my number is 30704706').name, 'Rafi');
	assert.equal(extractVolunteeredContactDetails('this is Rafi, can you help?').name, 'Rafi');
});
check('a lead-in that is not a name yields nothing', () => {
	assert.equal(extractVolunteeredContactDetails('I am looking for pricing').name, undefined);
	assert.equal(extractVolunteeredContactDetails('I am interested in a booking').name, undefined);
});
check('email + phone + list-style name still work', () => {
	const out = extractVolunteeredContactDetails('Rafi Mukadam, 30704706, rafi@gmail.com');
	assert.equal(out.name, 'Rafi Mukadam');
	assert.equal(out.phone, '30704706');
	assert.equal(out.email, 'rafi@gmail.com');
});
check('casual chatter yields nothing', () => {
	assert.deepEqual(extractVolunteeredContactDetails('ok thanks'), {});
});

console.log(`\n${passed} assertions passed\n`);
