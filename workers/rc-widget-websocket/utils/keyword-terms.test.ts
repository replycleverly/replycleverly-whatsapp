/**
 * Tests for the keyword-leg weight.
 *
 *     node --experimental-strip-types utils/keyword-terms.test.ts
 *     npm test            (from workers/rc-widget-websocket)
 */
import assert from 'node:assert/strict';

import { SINGLE_TERM_KEYWORD_WEIGHT, keywordLegWeight, meaningfulKeywordTerms } from './keyword-terms.ts';

let passed = 0;
function check(name: string, fn: () => void) {
	fn();
	passed++;
	console.log(`  ✓ ${name}`);
}

console.log('keyword-terms');

check('the QA question reduces to the single word "business"', () => {
	assert.deepEqual(meaningfulKeywordTerms('Can you tell me more about your business?'), ['business']);
	assert.equal(keywordLegWeight('Can you tell me more about your business?'), SINGLE_TERM_KEYWORD_WEIGHT);
});

check('a question with two real words keeps full weight', () => {
	assert.deepEqual(meaningfulKeywordTerms("What's the pricing plan?"), ['pricing', 'plan']);
	assert.equal(keywordLegWeight("What's the pricing plan?"), 1);
});

check('filler-only and empty queries weigh nothing', () => {
	assert.deepEqual(meaningfulKeywordTerms('Can you tell me more?'), []);
	assert.equal(keywordLegWeight('Can you tell me more?'), 0);
	assert.equal(keywordLegWeight(''), 0);
});

check('Arabic filler is dropped the same way', () => {
	assert.deepEqual(meaningfulKeywordTerms('هل ممكن تخبرني عن الخدمات و الأسعار؟'), ['تخبرني', 'الخدمات', 'الأسعار']);
	assert.equal(keywordLegWeight('ممكن الخدمات'), SINGLE_TERM_KEYWORD_WEIGHT);
});

check('repeated words count once', () => {
	assert.equal(keywordLegWeight('business business BUSINESS'), SINGLE_TERM_KEYWORD_WEIGHT);
});

console.log(`\n${passed} keyword-terms checks passed`);
