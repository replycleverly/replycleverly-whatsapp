/**
 * Tests for the Telegram text helpers. No test framework is configured, so this
 * runs directly on Node's type stripping:
 *
 *     node --experimental-strip-types utils/telegram-text.test.ts
 *     npm test            (from workers/rc-widget-websocket)
 *
 * Exits non-zero on the first failed assertion.
 */
import assert from 'node:assert/strict';

import { telegramDisplayName, telegramMessageText } from './telegram-text.ts';

let passed = 0;
function check(name: string, fn: () => void) {
	fn();
	passed++;
	console.log(`  ✓ ${name}`);
}

console.log('telegramMessageText');
check('plain text wins', () => {
	assert.equal(telegramMessageText({ text: 'Hi there', caption: 'ignored' }), 'Hi there');
});
check('media without caption gets a placeholder', () => {
	assert.equal(telegramMessageText({ photo: [{ file_id: 'x' }] }), '[Sent a photo]');
	assert.equal(telegramMessageText({ voice: { file_id: 'x' } }), '[Sent a voice message]');
});
check('media with caption keeps both', () => {
	assert.equal(telegramMessageText({ document: { file_id: 'x' }, caption: 'Invoice' }), '[Sent a file]\nInvoice');
});
check('service messages give nothing to ingest', () => {
	assert.equal(telegramMessageText({ pinned_message: {} }), null);
	assert.equal(telegramMessageText({ text: '' }), null);
});

console.log('telegramDisplayName');
check('first and last name', () => {
	assert.equal(telegramDisplayName({ first_name: 'Sara', last_name: 'Ali', username: 'sara' }), 'Sara Ali');
});
check('falls back to @username', () => {
	assert.equal(telegramDisplayName({ username: 'acme' }), '@acme');
});
check('nothing usable', () => {
	assert.equal(telegramDisplayName(null), null);
	assert.equal(telegramDisplayName({}), null);
});

console.log(`\n${passed} passed`);
