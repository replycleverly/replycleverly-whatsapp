/**
 * Tests for the AI → human handover custody rules. No test framework is
 * configured, so this runs directly on Node's type stripping:
 *
 *     node --experimental-strip-types utils/handover-state.test.ts
 *     npm test            (from workers/rc-widget-websocket)
 *
 * Exits non-zero on the first failed assertion.
 */
import assert from 'node:assert/strict';

import { conversationCustody, decideHandoverTransition, isHumanCustody } from './handover-state.ts';

const AGENT = '2f6c9d1e-0000-7000-8000-000000000001';

/** The four states a conversation row can be in. */
const aiHolds = { assigned_agent_id: null, assignment_status: 'none' };
const waiting = { assigned_agent_id: null, assignment_status: 'queued' };
const timedOut = { assigned_agent_id: null, assignment_status: 'timeout' };
const claimed = { assigned_agent_id: AGENT, assignment_status: 'assigned' };

let passed = 0;
function check(name: string, fn: () => void) {
	fn();
	passed++;
	console.log(`  ✓ ${name}`);
}

console.log('handover-state');

// ── custody ──
check('the AI owns an unescalated conversation', () => {
	assert.equal(conversationCustody(aiHolds), 'ai');
	assert.equal(isHumanCustody(aiHolds), false);
});

check('a queued conversation is waiting for a human, not for the bot', () => {
	assert.equal(conversationCustody(waiting), 'waiting');
	assert.equal(isHumanCustody(waiting), true);
});

check('a timed-out wait returns the next reply to the AI (it became a ticket)', () => {
	// The wait expired, the dispatcher raised the ticket and told the customer
	// the team will email them. No human is coming to the CONVERSATION any more,
	// so the bot must answer the next message instead of leaving it unanswered
	// for good — which is what treating 'timeout' as human custody did.
	assert.equal(conversationCustody(timedOut), 'ai');
	assert.equal(isHumanCustody(timedOut), false);
});

check('a claimed conversation belongs to its agent', () => {
	assert.equal(conversationCustody(claimed), 'agent');
	assert.equal(isHumanCustody(claimed), true);
});

check('an assigned agent outranks a stale assignment_status', () => {
	// The claim writes assigned_agent_id and assignment_status together, but a
	// row read mid-write must never come back as "the bot may answer".
	assert.equal(conversationCustody({ assigned_agent_id: AGENT, assignment_status: 'queued' }), 'agent');
	assert.equal(conversationCustody({ assigned_agent_id: AGENT, assignment_status: 'none' }), 'agent');
});

check('an unknown or missing row leaves the AI answering', () => {
	// Fails open: a transient read fault must not leave the customer in silence.
	assert.equal(conversationCustody(null), 'ai');
	assert.equal(conversationCustody(undefined), 'ai');
	assert.equal(conversationCustody({}), 'ai');
	assert.equal(conversationCustody({ assigned_agent_id: null, assignment_status: null }), 'ai');
});

check('an empty agent id is not an agent', () => {
	assert.equal(conversationCustody({ assigned_agent_id: '', assignment_status: 'queued' }), 'waiting');
});

// ── handover transition ──
check('escalating an AI-held conversation requests the handover', () => {
	assert.deepEqual(decideHandoverTransition(aiHolds), { action: 'request' });
});

check('escalating twice produces ONE handover', () => {
	// The second "can I speak to someone?" must not re-message the customer,
	// re-enqueue the conversation, or re-alert the team.
	assert.deepEqual(decideHandoverTransition(waiting), { action: 'skip', reason: 'already_waiting' });
});

check('a wait that timed out CAN be re-queued by a fresh request', () => {
	// Not a repeat: that wait is over and its ticket is filed. A customer who
	// asks for a person again gets a new queue entry rather than silence, and
	// findOpenTicketForConversation keeps it from filing a second ticket.
	assert.deepEqual(decideHandoverTransition(timedOut), { action: 'request' });
});

check('an agent-owned conversation is never handed over again', () => {
	assert.deepEqual(decideHandoverTransition(claimed), { action: 'skip', reason: 'already_assigned' });
});

check('a conversation handed back to the AI can escalate again', () => {
	// Release-to-AI resets assignment_status to 'none' and clears the agent —
	// the next request for a human has to start a fresh handover.
	assert.deepEqual(decideHandoverTransition({ assigned_agent_id: null, assignment_status: 'none' }), { action: 'request' });
});

console.log(`\n${passed} passed`);
