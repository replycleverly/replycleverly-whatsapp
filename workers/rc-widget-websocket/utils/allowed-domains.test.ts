/**
 * Tests for the widget's allowed-domains matcher and the always-allowed
 * ReplyCleverly app hosts. No test framework is configured, so this runs
 * directly on Node's type stripping:
 *
 *     node --experimental-strip-types utils/allowed-domains.test.ts
 *     npm test            (from workers/rc-widget-websocket)
 *
 * Exits non-zero on the first failed assertion.
 */
import assert from 'node:assert/strict';

import { isDashboardHostname, isRequestOriginAllowed, requestHostname } from './allowed-domains.ts';

let passed = 0;
function check(name: string, fn: () => void) {
	fn();
	passed++;
	console.log(`  ✓ ${name}`);
}

/** The middleware's gate: the tenant list OR a ReplyCleverly app host. */
const allowed = (origin: string | null, list: string[], appBaseUrl?: string) => {
	const host = requestHostname({ origin, referer: null });
	return isRequestOriginAllowed(host, list) || isDashboardHostname(host, appBaseUrl);
};

console.log('allowed-domains (worker)');

check('both ReplyCleverly app hosts are allowed even when the list excludes them', () => {
	assert.equal(allowed('https://app.replycleverly.xyz', ['shop.example.com']), true);
	assert.equal(allowed('https://app.replycleverly.com', ['shop.example.com']), true);
});

check('they stay allowed whatever APP_BASE_URL this environment uses', () => {
	assert.equal(allowed('https://app.replycleverly.com', ['shop.example.com'], 'https://app.replycleverly.xyz'), true);
	assert.equal(allowed('https://app.replycleverly.xyz', ['shop.example.com'], 'http://localhost:3000'), true);
});

check('APP_BASE_URL (e.g. localhost in dev) is still allowed', () => {
	assert.equal(allowed('http://localhost:3000', ['shop.example.com'], 'http://localhost:3000'), true);
});

check('other hosts, including look-alikes, are still blocked by a restricted list', () => {
	assert.equal(allowed('https://evil.example.org', ['shop.example.com']), false);
	assert.equal(allowed('https://app.replycleverly.com.evil.org', ['shop.example.com']), false);
	assert.equal(allowed('https://replycleverly.com', ['shop.example.com']), false);
	assert.equal(allowed('https://other.replycleverly.com', ['shop.example.com']), false);
});

check('a restricted widget still rejects a request with no Origin or Referer', () => {
	assert.equal(allowed(null, ['shop.example.com']), false);
});

check('tenant entries still match, including wildcards and the apex', () => {
	assert.equal(allowed('https://shop.example.com', ['shop.example.com']), true);
	assert.equal(allowed('https://a.example.com', ['*.example.com']), true);
	assert.equal(allowed('https://example.com', ['*.example.com']), true);
});

check('an empty list stays unrestricted', () => {
	assert.equal(allowed('https://anything.test', []), true);
});

console.log(`\n${passed} checks passed`);
