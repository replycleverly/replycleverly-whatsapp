/**
 *     node --experimental-strip-types utils/team-metadata.test.ts
 *     npm test            (from workers/rc-widget-websocket)
 */
import assert from 'node:assert/strict';

import { isAiChannelEnabled, isCommentAiEnabled } from './ai-channel-toggles.ts';

let passed = 0;
function check(name: string, fn: () => void) {
	fn();
	passed++;
	console.log(`  ✓ ${name}`);
}

// Only agent_runtime_config is read; the rest of the team row is irrelevant here.
const team = (runtime: unknown) => ({ agent_runtime_config: runtime }) as never;

console.log('isAiChannelEnabled (DMs)');
check('website defaults on, other channels default off', () => {
	assert.equal(isAiChannelEnabled(team({}), 'website'), true);
	assert.equal(isAiChannelEnabled(team({}), 'telegram'), false);
	assert.equal(isAiChannelEnabled(null, 'website'), true);
	assert.equal(isAiChannelEnabled(null, 'instagram'), false);
});
check('an explicit value wins', () => {
	const config = team({ deploymentChannels: { website: false, telegram: true } });
	assert.equal(isAiChannelEnabled(config, 'website'), false);
	assert.equal(isAiChannelEnabled(config, 'telegram'), true);
});

console.log('isCommentAiEnabled');
check('off unless the channel is explicitly true', () => {
	assert.equal(isCommentAiEnabled(null, 'instagram'), false);
	assert.equal(isCommentAiEnabled(team({}), 'instagram'), false);
	assert.equal(isCommentAiEnabled(team({ commentAiChannels: {} }), 'instagram'), false);
	assert.equal(isCommentAiEnabled(team({ commentAiChannels: { instagram: 'yes' } }), 'instagram'), false);
});
check('per channel, and independent of the DM toggle', () => {
	const config = team({ commentAiChannels: { instagram: true }, deploymentChannels: { instagram: false } });
	assert.equal(isCommentAiEnabled(config, 'instagram'), true);
	assert.equal(isCommentAiEnabled(config, 'facebook'), false);
	assert.equal(isAiChannelEnabled(config, 'instagram'), false);
});

console.log(`\n${passed} passed`);
