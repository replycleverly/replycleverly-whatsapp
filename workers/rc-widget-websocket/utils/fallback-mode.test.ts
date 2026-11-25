/**
 * Tests for the owner's "When No Information is Available" rules. No test
 * framework is configured, so this runs on Node's type stripping:
 *
 *     node --experimental-strip-types utils/fallback-mode.test.ts
 *     npm test            (from workers/rc-widget-websocket)
 *
 * Exits non-zero on the first failed assertion.
 */
import assert from 'node:assert/strict';

import { DEFAULT_FALLBACK_MODE, resolveFallbackMode, shouldRaiseNoAnswerTicket } from './fallback-mode.ts';

let passed = 0;
function check(name: string, fn: () => void) {
	fn();
	passed++;
	console.log(`  ✓ ${name}`);
}

console.log('fallback-mode');

// ── resolveFallbackMode ──
check('reads the owner choice off the team config', () => {
	assert.equal(resolveFallbackMode({ agent_behaviour_config: { behaviour_on_no_information: 'create_ticket' } }), 'create_ticket');
});

check('a missing, unknown or non-string value falls back to escalate_to_human', () => {
	assert.equal(resolveFallbackMode(null), DEFAULT_FALLBACK_MODE);
	assert.equal(resolveFallbackMode({ agent_behaviour_config: null }), DEFAULT_FALLBACK_MODE);
	assert.equal(resolveFallbackMode({ agent_behaviour_config: { behaviour_on_no_information: 'suspend' } }), DEFAULT_FALLBACK_MODE);
	assert.equal(resolveFallbackMode({ agent_behaviour_config: { behaviour_on_no_information: 7 } }), DEFAULT_FALLBACK_MODE);
});

// ── shouldRaiseNoAnswerTicket ──
const unanswered = { noAnswer: true, sufficiency: 'sufficient', hasQuestion: true } as const;

check('the model reporting an unanswered question raises a ticket in create_ticket mode', () => {
	assert.equal(shouldRaiseNoAnswerTicket({ fallbackMode: 'create_ticket', ...unanswered }), true);
});

check('no other fallback mode raises one — this is the create_ticket contract', () => {
	assert.equal(shouldRaiseNoAnswerTicket({ fallbackMode: 'escalate_to_human', ...unanswered }), false);
	assert.equal(shouldRaiseNoAnswerTicket({ fallbackMode: 'decline_politely', ...unanswered }), false);
	assert.equal(shouldRaiseNoAnswerTicket({ fallbackMode: 'custom_response', ...unanswered }), false);
});

check('an answered question never raises one', () => {
	assert.equal(
		shouldRaiseNoAnswerTicket({ fallbackMode: 'create_ticket', noAnswer: false, sufficiency: 'sufficient', hasQuestion: true }),
		false,
	);
	assert.equal(
		shouldRaiseNoAnswerTicket({ fallbackMode: 'create_ticket', noAnswer: false, sufficiency: 'partial', hasQuestion: true }),
		false,
	);
});

check('empty retrieval raises one when the model reported nothing', () => {
	// The backstop: a model that omits the flag (or returns junk for it) must
	// not silence a question nothing could answer.
	assert.equal(
		shouldRaiseNoAnswerTicket({ fallbackMode: 'create_ticket', noAnswer: null, sufficiency: 'insufficient', hasQuestion: true }),
		true,
	);
});

check('a model that says it answered is believed over empty retrieval', () => {
	// Otherwise the first "hi" to a business with an empty knowledge base, while
	// the intent engine is down, files a ticket about a greeting.
	assert.equal(
		shouldRaiseNoAnswerTicket({ fallbackMode: 'create_ticket', noAnswer: false, sufficiency: 'insufficient', hasQuestion: true }),
		false,
	);
});

check('a weak-but-present match is left to the model', () => {
	assert.equal(
		shouldRaiseNoAnswerTicket({ fallbackMode: 'create_ticket', noAnswer: null, sufficiency: 'partial', hasQuestion: true }),
		false,
	);
});

check('a turn with no question never raises one, whatever retrieval scored', () => {
	// A greeting or a bare "sara@example.com" matches nothing in any knowledge
	// base; filing a ticket for it is noise, not custody.
	assert.equal(
		shouldRaiseNoAnswerTicket({ fallbackMode: 'create_ticket', noAnswer: true, sufficiency: 'insufficient', hasQuestion: false }),
		false,
	);
	assert.equal(
		shouldRaiseNoAnswerTicket({ fallbackMode: 'create_ticket', noAnswer: null, sufficiency: 'insufficient', hasQuestion: false }),
		false,
	);
});

console.log(`\n${passed} assertions passed`);
