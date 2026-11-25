/**
 * Tests for the classifier's recent-message context.
 *
 *     node --experimental-strip-types utils/intent-context.test.ts
 *     npm test            (from workers/rc-widget-websocket)
 */
import assert from 'node:assert/strict';

import { buildIntentContext, formatIntentContext } from './intent-context.ts';

let passed = 0;
function check(name: string, fn: () => void) {
	fn();
	passed++;
	console.log(`  ✓ ${name}`);
}

const NOTICE = "Our team isn't available right now.\n\nI've created support ticket TKT-01024 and we'll get back to you shortly.\n\nIs there anything else I can help you with?";

console.log('intent-context');

check('shows the ticket notice a bare "thats it." is answering', () => {
	const stored = [
		{ sender_type: 'user', content: 'Can I speak to someone' },
		{ sender_type: 'system', content: NOTICE },
		{ sender_type: 'user', content: 'thats it.' },
	];
	const context = buildIntentContext(stored, 'thats it.');
	assert.deepEqual(
		context.map((m) => m.role),
		['customer', 'notice'],
	);
	assert.ok(formatIntentContext(context).endsWith('Is there anything else I can help you with?'));
});

check('drops only the LAST copy of the current message', () => {
	const stored = [
		{ sender_type: 'user', content: 'ok' },
		{ sender_type: 'bot', content: 'Anything else?' },
		{ sender_type: 'user', content: 'ok' },
	];
	assert.deepEqual(buildIntentContext(stored, 'ok'), [
		{ role: 'customer', content: 'ok' },
		{ role: 'assistant', content: 'Anything else?' },
	]);
});

check('keeps the last few, skips blanks and unknown senders', () => {
	const stored = Array.from({ length: 8 }, (_, i) => ({ sender_type: i % 2 ? 'bot' : 'user', content: `m${i}` }));
	stored.push({ sender_type: 'bot', content: '   ' }, { sender_type: 'mystery', content: 'x' });
	const context = buildIntentContext(stored, 'nothing matches');
	assert.deepEqual(
		context.map((m) => m.content),
		['m5', 'm6', 'm7'],
	);
});

check('cuts a long message and flattens line breaks', () => {
	const context = buildIntentContext([{ sender_type: 'bot', content: 'a'.repeat(500) }], 'hi', { maxChars: 50 });
	assert.equal(context[0].content.length, 51);
	assert.equal(formatIntentContext([{ role: 'assistant', content: 'one\n\ntwo' }]), 'Assistant: one two');
});

check('no earlier messages → nothing to show', () => {
	assert.deepEqual(buildIntentContext([{ sender_type: 'user', content: 'hello' }], 'hello'), []);
	assert.equal(formatIntentContext([]), '');
});

console.log(`\n${passed} intent-context checks passed`);
