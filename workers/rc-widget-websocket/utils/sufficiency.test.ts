/**
 * Tests for the sufficiency gate's prompt side: which verdicts still write a
 * directive, and the disclaimer detector behind disclaimer_contradiction.
 *
 *     node --experimental-strip-types utils/sufficiency.test.ts
 *     npm test            (from workers/rc-widget-websocket)
 */
import assert from 'node:assert/strict';

import { assessSufficiency, hasNoInfoDisclaimer, sufficiencyDirective } from './sufficiency.ts';

let passed = 0;
function check(name: string, fn: () => void) {
	fn();
	passed++;
	console.log(`  ✓ ${name}`);
}

console.log('sufficiency');

check('a weak score is still reported as partial, for telemetry', () => {
	const verdict = assessSufficiency({ chunks: [{ id: 'k', content: 'x' }], topScore: 0.56, scored: true, hasLiveData: false, hasOffers: false, hasCtas: false });
	assert.equal(verdict.status, 'partial');
});

check('partial no longer writes a directive; insufficient still does', () => {
	assert.equal(sufficiencyDirective('sufficient'), null);
	assert.equal(sufficiencyDirective('partial'), null);
	assert.match(sufficiencyDirective('insufficient') ?? '', /found nothing/);
});

check('flags the QA reply that denied and then gave the information', () => {
	assert.equal(
		hasNoInfoDisclaimer("I don't have that specific information about our business available right now, but I can share that ReplyCleverly is an AI-powered platform."),
		true,
	);
	assert.equal(hasNoInfoDisclaimer('I do not have information on weekend hours.'), true);
	assert.equal(hasNoInfoDisclaimer('There is no information available about that plan.'), true);
	assert.equal(hasNoInfoDisclaimer('ليس لدي معلومات عن ذلك.'), true);
});

check('a plain answer or a precise gap is not a disclaimer', () => {
	assert.equal(hasNoInfoDisclaimer('We are open 9 to 5, Sunday to Thursday.'), false);
	assert.equal(hasNoInfoDisclaimer("I don't have the weekend hours, but weekdays are 9 to 5."), false);
	assert.equal(hasNoInfoDisclaimer(''), false);
});

console.log(`\n${passed} sufficiency checks passed`);
