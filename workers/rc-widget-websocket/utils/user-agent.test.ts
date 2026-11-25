/**
 * Tests for the User-Agent parser that fills conversation_metadata's
 * browser/os/device_type. No test framework is configured, so this runs
 * directly on Node's type stripping:
 *
 *     node --experimental-strip-types utils/user-agent.test.ts
 *     npm test            (from workers/rc-widget-websocket)
 *
 * Exits non-zero on the first failed assertion.
 */
import assert from 'node:assert/strict';

import { parseUserAgent } from './user-agent.ts';

let passed = 0;
function check(name: string, fn: () => void) {
	fn();
	passed++;
	console.log(`  ✓ ${name}`);
}

const parses = (ua: string, expected: { browser: string | null; os: string | null; deviceType: string }) =>
	assert.deepEqual(parseUserAgent(ua), expected, `unexpected parse for: ${ua}`);

console.log('user-agent (worker)');

check('no header at all is all-unknown, never a guessed desktop', () => {
	const blank = { browser: null, os: null, deviceType: 'unknown' };
	assert.deepEqual(parseUserAgent(null), blank);
	assert.deepEqual(parseUserAgent(undefined), blank);
	assert.deepEqual(parseUserAgent('   '), blank);
});

check('desktop browsers', () => {
	parses('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36', {
		browser: 'Chrome',
		os: 'Windows',
		deviceType: 'desktop',
	});
	parses('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.6 Safari/605.1.15', {
		browser: 'Safari',
		os: 'macOS',
		deviceType: 'desktop',
	});
	parses('Mozilla/5.0 (X11; Linux x86_64; rv:130.0) Gecko/20100101 Firefox/130.0', {
		browser: 'Firefox',
		os: 'Linux',
		deviceType: 'desktop',
	});
});

check('phones', () => {
	parses(
		'Mozilla/5.0 (iPhone; CPU iPhone OS 17_6_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.6 Mobile/15E148 Safari/604.1',
		{ browser: 'Safari', os: 'iOS', deviceType: 'mobile' },
	);
	parses('Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36', {
		browser: 'Chrome',
		os: 'Android',
		deviceType: 'mobile',
	});
});

check('tablets — an Android tablet is Android WITHOUT the Mobile token', () => {
	parses('Mozilla/5.0 (Linux; Android 13; SM-X710) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36', {
		browser: 'Chrome',
		os: 'Android',
		deviceType: 'tablet',
	});
	parses('Mozilla/5.0 (iPad; CPU OS 17_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.6 Mobile/15E148 Safari/604.1', {
		browser: 'Safari',
		os: 'iOS',
		deviceType: 'tablet',
	});
});

check('iPadOS 13+ desktop-mode UA is still an iPad, not a Mac', () => {
	parses(
		'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.6 Mobile/15E148 Safari/604.1',
		{ browser: 'Safari', os: 'iOS', deviceType: 'tablet' },
	);
});

check('Chromium browsers are not misreported as Chrome or Safari', () => {
	parses('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 Edg/131.0.0.0', {
		browser: 'Edge',
		os: 'Windows',
		deviceType: 'desktop',
	});
	parses('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36 OPR/115.0.0.0', {
		browser: 'Opera',
		os: 'Windows',
		deviceType: 'desktop',
	});
	parses(
		'Mozilla/5.0 (Linux; Android 14; SM-S928B) AppleWebKit/537.36 (KHTML, like Gecko) SamsungBrowser/27.0 Chrome/125.0.0.0 Mobile Safari/537.36',
		{ browser: 'Samsung Internet', os: 'Android', deviceType: 'mobile' },
	);
});

check('iOS browsers use CriOS/FxiOS, not Chrome/Firefox', () => {
	parses(
		'Mozilla/5.0 (iPhone; CPU iPhone OS 17_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/131.0.0.0 Mobile/15E148 Safari/604.1',
		{ browser: 'Chrome', os: 'iOS', deviceType: 'mobile' },
	);
	parses(
		'Mozilla/5.0 (iPhone; CPU iPhone OS 17_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) FxiOS/131.0 Mobile/15E148 Safari/604.1',
		{ browser: 'Firefox', os: 'iOS', deviceType: 'mobile' },
	);
});

check('a UA that identifies nothing stays unknown rather than defaulting', () => {
	parses('curl/8.7.1', { browser: null, os: null, deviceType: 'unknown' });
});

console.log(`\n${passed} checks passed`);
