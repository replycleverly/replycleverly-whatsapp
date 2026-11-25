/**
 * Tests for the closing-remark trigger. No test framework is configured, so this
 * runs directly on Node's type stripping:
 *
 *     node --experimental-strip-types utils/closing-intent.test.ts
 *     npm test            (from workers/rc-widget-websocket)
 *
 * Exits non-zero on the first failed assertion.
 */
import assert from 'node:assert/strict';

import { ANYTHING_ELSE_QUESTION, endsWithFollowUpQuestion, isClosingRemark, isFollowUpDecline } from './closing-intent.ts';

let passed = 0;
function check(name: string, fn: () => void) {
	fn();
	passed++;
	console.log(`  ✓ ${name}`);
}

const closes = (message: string) => assert.equal(isClosingRemark(message), true, `expected a closing remark: ${message}`);
const doesNot = (message: string) => assert.equal(isClosingRemark(message), false, `expected NOT a closing remark: ${message}`);

console.log('closing-intent (worker)');

// ── gratitude, the headline case ──
check('bare thanks in every spelling', () => {
	closes('thanks');
	closes('Thank you');
	closes('thank you!');
	closes('THANKS!!!');
	closes('thankyou');
	closes('thx');
	closes('ty');
	closes('tysm');
});

check('gratitude with decoration and emoji', () => {
	closes('thanks 🙏');
	closes('thank you so much 😊');
	closes('ok, thanks!');
	closes('great, thank you');
	closes('perfect thanks');
	closes('appreciate it');
	closes('much appreciated');
});

// ── explicit sign-offs ──
check('farewells and done markers', () => {
	closes('bye');
	closes('goodbye');
	closes('cheers');
	closes("that's all");
	closes('nothing else');
	closes('no thanks');
	closes('have a good day');
});

// ── Arabic ──
check('arabic gratitude and farewells', () => {
	closes('شكرا');
	closes('شكراً');
	closes('شكرا جزيلا');
	closes('مشكور');
	closes('تسلم');
	closes('يعطيك العافية');
	closes('مع السلامة');
});

// ── the invariant: a question is never a sign-off ──
check('polite prefix on a real question does not fire', () => {
	doesNot('thanks, but how do I cancel?');
	doesNot('thanks. how do i cancel');
	doesNot('thank you, can you send me the invoice');
	doesNot('thanks — what time do you open');
	doesNot('thanks, i need one more thing');
	doesNot('thanks, please send the receipt');
	doesNot('شكرا، كيف الغي الاشتراك');
	doesNot('شكرا هل يوجد توصيل');
});

check('a bare question never fires', () => {
	doesNot('how much is it');
	doesNot('what are your hours?');
	doesNot('can you help me');
	doesNot('do you deliver');
});

// ── the other invariant: ambiguous acknowledgements are left to the idle close ──
check('bare acknowledgements are not treated as sign-offs', () => {
	doesNot('ok');
	doesNot('okay');
	doesNot('got it');
	doesNot('perfect');
	doesNot('yes');
	doesNot('sure');
	doesNot('تمام');
});

check('ordinary messages never fire', () => {
	doesNot('');
	doesNot('   ');
	doesNot('my order number is 4823');
	doesNot('I want to book a table for 4');
	doesNot('the payment failed again');
	// "ty" inside another word must not match.
	doesNot('city');
	doesNot('warranty');
});

check('a long message is never a sign-off, however polite', () => {
	doesNot('thanks for that but I also wanted to mention the delivery arrived late last week and the box was damaged on one corner');
});

check('non-string input is rejected rather than thrown at', () => {
	assert.equal(isClosingRemark(undefined as unknown as string), false);
	assert.equal(isClosingRemark(null as unknown as string), false);
	assert.equal(isClosingRemark(42 as unknown as string), false);
});

// ── answers to the follow-up question ("Do you have any further questions?") ──
const declines = (message: string) => assert.equal(isFollowUpDecline(message), true, `expected a follow-up decline: ${message}`);
const notDecline = (message: string) => assert.equal(isFollowUpDecline(message), false, `expected NOT a follow-up decline: ${message}`);

check('bare negatives close the chat under the follow-up question', () => {
	declines('no');
	declines('No.');
	declines('nope 🙂');
	declines('nah');
	declines("that's it");
	declines('all good');
	declines("I'm good");
	declines('No, I am good');
	declines('nope thats it');
	declines('لا');
	declines('خلاص');
});

check('closing remarks still count under the follow-up question', () => {
	declines('no thanks');
	declines('thank you!');
	declines('bye');
});

check('a real follow-up is never a decline', () => {
	notDecline('yes');
	notDecline('no, the other one');
	notDecline('no, what about delivery?');
	notDecline('nothing arrived yet');
	notDecline('one more thing');
	notDecline('');
});

check('bare negatives are NOT closing remarks out of context', () => {
	doesNot('no');
	doesNot('all good');
	doesNot("that's it");
});

// ── the question a bare decline answers ──
check('recognises a message that ends by asking "anything else?"', () => {
	assert.equal(endsWithFollowUpQuestion(ANYTHING_ELSE_QUESTION), true);
	assert.equal(endsWithFollowUpQuestion("Our team isn't available right now.\n\nI've created support ticket TKT-01024 and we'll get back to you shortly.\n\nIs there anything else I can help you with?"), true);
	assert.equal(endsWithFollowUpQuestion('Do you have any further questions?'), true);
	assert.equal(endsWithFollowUpQuestion('Anything else?'), true);
});

check('does not fire on a question buried mid-message or on an ordinary reply', () => {
	assert.equal(endsWithFollowUpQuestion('Is there anything else I can help you with? Our hours are 9 to 5.'), false);
	assert.equal(endsWithFollowUpQuestion('We are open 9 to 5.'), false);
	assert.equal(endsWithFollowUpQuestion('Which plan do you want?'), false);
	assert.equal(endsWithFollowUpQuestion(''), false);
});

console.log(`\n${passed} closing-intent checks passed`);
