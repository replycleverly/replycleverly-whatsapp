/**
 * Tests for the conversation lifecycle decision — the single gate the ChatRoom
 * runs before an inbound customer message touches anything. No test framework
 * is configured, so this runs directly on Node's type stripping:
 *
 *     node --experimental-strip-types utils/conversation-lifecycle.test.ts
 *     npm test            (from workers/rc-widget-websocket)
 *
 * Exits non-zero on the first failed assertion.
 */
import assert from 'node:assert/strict';

import { classifyCustomerMessage, isTerminalConversationStatus } from './conversation-lifecycle.ts';

const NOW = Date.parse('2026-08-18T12:00:00.000Z');
const minutesAgo = (minutes: number) => new Date(NOW - minutes * 60_000).toISOString();

/** A conversation the team resolved `minutes` ago, having asked for a rating. */
const resolvedAwaitingRating = (minutes: number) => ({
	status: 'resolved',
	csat_requested_at: minutesAgo(minutes),
	csat_rating: null,
});

let passed = 0;
function check(name: string, fn: () => void) {
	fn();
	passed++;
	console.log(`  ✓ ${name}`);
}

console.log('conversation-lifecycle');

// ── terminal statuses ──
check('only resolved is terminal', () => {
	assert.equal(isTerminalConversationStatus('resolved'), true);
	assert.equal(isTerminalConversationStatus('open'), false);
	assert.equal(isTerminalConversationStatus('snoozed'), false);
	assert.equal(isTerminalConversationStatus(null), false);
	assert.equal(isTerminalConversationStatus(undefined), false);
});

// ── a live conversation takes its own messages ──
check('an open conversation accepts every message', () => {
	assert.equal(classifyCustomerMessage({ status: 'open' }, 'Hi', NOW), 'accept');
	assert.equal(classifyCustomerMessage({ status: 'open' }, '4', NOW), 'accept');
	assert.equal(classifyCustomerMessage({ status: 'snoozed' }, 'Hi', NOW), 'accept');
});

check('an open conversation awaiting a rating still takes its messages', () => {
	// The idle CSAT prompt goes out while the chat is still open; capture then
	// happens on the normal path, not through this gate.
	const conversation = { status: 'open', csat_requested_at: minutesAgo(1), csat_rating: null };
	assert.equal(classifyCustomerMessage(conversation, '4', NOW), 'accept');
});

// ── CSAT inside the window ──
check('a rating inside the window is captured on the resolved conversation', () => {
	assert.equal(classifyCustomerMessage(resolvedAwaitingRating(1), '4', NOW), 'csat_capture');
	assert.equal(classifyCustomerMessage(resolvedAwaitingRating(14), '4/5', NOW), 'csat_capture');
	assert.equal(classifyCustomerMessage(resolvedAwaitingRating(1), '4 stars', NOW), 'csat_capture');
	assert.equal(classifyCustomerMessage(resolvedAwaitingRating(1), '😍', NOW), 'csat_capture');
});

// ── CSAT after the window ──
check('a rating AFTER the window starts a new conversation', () => {
	assert.equal(classifyCustomerMessage(resolvedAwaitingRating(15), '4', NOW), 'new_conversation');
	assert.equal(classifyCustomerMessage(resolvedAwaitingRating(60 * 24), '4', NOW), 'new_conversation');
	assert.equal(classifyCustomerMessage(resolvedAwaitingRating(60 * 24 * 30), '5/5', NOW), 'new_conversation');
});

// ── the invariant: CSAT never consumes a real message ──
check('a normal message containing 1–5 INSIDE the window starts a new conversation', () => {
	for (const message of ['Table for 4 please', 'I have 4 questions', 'There are 5 people', 'My booking number is 4']) {
		assert.equal(classifyCustomerMessage(resolvedAwaitingRating(1), message, NOW), 'new_conversation', message);
	}
});

check('a normal message containing 1–5 AFTER the window starts a new conversation', () => {
	for (const message of ['Table for 4 please', 'I have 4 questions', 'There are 5 people', 'My booking number is 4']) {
		assert.equal(classifyCustomerMessage(resolvedAwaitingRating(120), message, NOW), 'new_conversation', message);
	}
});

// ── resolved is terminal, with or without CSAT ──
check('a resolved conversation that was never asked to rate starts a new conversation', () => {
	const conversation = { status: 'resolved', csat_requested_at: null, csat_rating: null };
	assert.equal(classifyCustomerMessage(conversation, 'Hi', NOW), 'new_conversation');
	// Even a bare digit: with no request outstanding it is just a message.
	assert.equal(classifyCustomerMessage(conversation, '4', NOW), 'new_conversation');
});

check('an expired request with no rating leaves the row untouched and reroutes', () => {
	const conversation = resolvedAwaitingRating(60);
	assert.equal(classifyCustomerMessage(conversation, 'Hi again', NOW), 'new_conversation');
	// csat_rating stays NULL — an unanswered request is not a zero score.
	assert.equal(conversation.csat_rating, null);
});

check('a rating already captured cannot be captured twice', () => {
	const conversation = { status: 'resolved', csat_requested_at: minutesAgo(1), csat_rating: 5 };
	assert.equal(classifyCustomerMessage(conversation, '3', NOW), 'new_conversation');
});

check('every later message reaches the same decision — no drift after the first', () => {
	const conversation = resolvedAwaitingRating(30);
	assert.equal(classifyCustomerMessage(conversation, 'Hi', NOW), 'new_conversation');
	assert.equal(classifyCustomerMessage(conversation, 'Are you there?', NOW + 60_000), 'new_conversation');
	assert.equal(classifyCustomerMessage(conversation, '5', NOW + 120_000), 'new_conversation');
});

console.log(`\n${passed} checks passed`);
