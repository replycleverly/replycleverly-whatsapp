/**
 * Tests for the business-profile knowledge line.
 *
 *     node --experimental-strip-types utils/business-profile.test.ts
 *     npm test            (from workers/rc-widget-websocket)
 */
import assert from 'node:assert/strict';

import { BUSINESS_PROFILE_CHUNK_ID, businessProfileChunk, withBusinessProfile } from './business-profile.ts';
import type { KnowledgeChunk } from './knowledge.ts';

let passed = 0;
function check(name: string, fn: () => void) {
	fn();
	passed++;
	console.log(`  ✓ ${name}`);
}

const retrieved: KnowledgeChunk[] = [{ id: 'k1', content: 'Q: Can I add more than one business? A: Yes.' }];
const DESC = 'ReplyCleverly is an AI-powered customer communication platform.';

console.log('business-profile');

check('the description becomes the last knowledge line', () => {
	const out = withBusinessProfile(retrieved, DESC);
	assert.equal(out.length, 2);
	assert.equal(out[1].id, BUSINESS_PROFILE_CHUNK_ID);
	assert.equal(out[1].content, `About the business: ${DESC}`);
	assert.equal(out[1].image_url, undefined);
	assert.equal(out[0].id, 'k1');
});

check('no description, blank description → nothing added', () => {
	assert.equal(withBusinessProfile(retrieved, null), retrieved);
	assert.equal(withBusinessProfile(retrieved, '   '), retrieved);
	assert.equal(businessProfileChunk(undefined), null);
});

check('an empty context stays empty (the no-knowledge prompt must still fire)', () => {
	assert.deepEqual(withBusinessProfile([], DESC), []);
});

check('whitespace is folded and a very long description is cut', () => {
	assert.equal(businessProfileChunk('  a \n\n b  ')?.content, 'About the business: a b');
	const long = businessProfileChunk('x'.repeat(5000))!.content;
	assert.ok(long.length < 1300 && long.endsWith('…'));
});

check('never added twice', () => {
	const once = withBusinessProfile(retrieved, DESC);
	assert.equal(withBusinessProfile(once, DESC), once);
});

console.log(`\n${passed} business-profile checks passed`);
