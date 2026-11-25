/**
 *     node --experimental-strip-types utils/channel-surface.test.ts
 *     npm test            (from workers/rc-widget-websocket)
 */
import assert from 'node:assert/strict';

import { isAiAllowed, isAutomatedMessageAllowed, publicSurfaceOf, storyRecipient } from './channel-surface.ts';

let passed = 0;
function check(name: string, fn: () => void) {
	fn();
	passed++;
	console.log(`  ✓ ${name}`);
}

console.log('publicSurfaceOf');
check('comment threads (Meta and TikTok)', () => {
	assert.equal(publicSurfaceOf('comment:1789'), 'comment');
	assert.equal(publicSurfaceOf('comment:7001:1789'), 'comment');
});
check('story threads', () => {
	assert.equal(publicSurfaceOf('story:2468'), 'story');
});
check('a DM recipient, telegram chat id, phone, empty and null are chats', () => {
	for (const address of ['2468', '-100123', '+15551234567', '', null, undefined]) {
		assert.equal(publicSurfaceOf(address), null);
	}
});

console.log('storyRecipient');
check('strips the story prefix, passes anything else through', () => {
	assert.equal(storyRecipient('story:2468'), '2468');
	assert.equal(storyRecipient('2468'), '2468');
});

console.log('isAiAllowed / isAutomatedMessageAllowed');
check('comments and stories get no AI answer and no automated message', () => {
	for (const surface of ['comment', 'story'] as const) {
		assert.equal(isAiAllowed(surface), false);
		assert.equal(isAutomatedMessageAllowed(surface), false);
	}
});
check('an ordinary chat keeps both', () => {
	assert.equal(isAiAllowed(null), true);
	assert.equal(isAutomatedMessageAllowed(null), true);
	assert.equal(isAiAllowed(undefined), true);
});

console.log(`\n${passed} passed`);
