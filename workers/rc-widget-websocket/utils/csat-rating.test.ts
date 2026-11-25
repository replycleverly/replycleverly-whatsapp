/**
 * Tests for the CSAT rating contract. No test framework is configured, so this
 * runs directly on Node's type stripping:
 *
 *     node --experimental-strip-types utils/csat-rating.test.ts
 *     npm test            (from workers/rc-widget-websocket)
 *
 * Exits non-zero on the first failed assertion.
 */
import assert from 'node:assert/strict';

import { CSAT_REPLY_WINDOW_MS, hasCsatBeenHandled, hasCsatRating, isCsatPending, parseCsatRating } from './csat-rating.ts';

const NOW = Date.parse('2026-08-18T12:00:00.000Z');
/** A request sent `minutes` ago, still unanswered. */
const requestedMinutesAgo = (minutes: number) => ({
	csat_requested_at: new Date(NOW - minutes * 60_000).toISOString(),
	csat_rating: null,
});

let passed = 0;
function check(name: string, fn: () => void) {
	fn();
	passed++;
	console.log(`  ✓ ${name}`);
}

console.log('csat-rating (worker)');

// ── the reply window ──
check('a request inside the window is pending', () => {
	assert.equal(isCsatPending(requestedMinutesAgo(1), NOW), true);
	assert.equal(isCsatPending(requestedMinutesAgo(14), NOW), true);
});

check('a request past the window is NOT pending', () => {
	assert.equal(isCsatPending(requestedMinutesAgo(15), NOW), false);
	assert.equal(isCsatPending(requestedMinutesAgo(60), NOW), false);
	assert.equal(isCsatPending(requestedMinutesAgo(60 * 24 * 30), NOW), false);
});

check('the window boundary is exclusive', () => {
	const requestedAt = new Date(NOW - CSAT_REPLY_WINDOW_MS).toISOString();
	assert.equal(isCsatPending({ csat_requested_at: requestedAt, csat_rating: null }, NOW), false);
	assert.equal(isCsatPending({ csat_requested_at: requestedAt, csat_rating: null }, NOW - 1), true);
});

check('never asked, already rated, or unparseable timestamps are not pending', () => {
	assert.equal(isCsatPending({ csat_requested_at: null, csat_rating: null }, NOW), false);
	assert.equal(isCsatPending({ ...requestedMinutesAgo(1), csat_rating: 4 }, NOW), false);
	assert.equal(isCsatPending({ csat_requested_at: 'not-a-date', csat_rating: null }, NOW), false);
});

check('an expired request keeps csat_requested_at, so it is never re-asked', () => {
	const expired = requestedMinutesAgo(60);
	assert.equal(isCsatPending(expired, NOW), false);
	assert.equal(hasCsatBeenHandled(expired), true);
	// No rating was ever captured — the column stays NULL.
	assert.equal(expired.csat_rating, null);
	assert.equal(hasCsatRating(expired), false);
});

// ── what counts as a rating ──
check('bare 1–5 digits parse', () => {
	for (const score of [1, 2, 3, 4, 5]) {
		assert.equal(parseCsatRating(String(score)), score);
	}
});

check('the supported rating forms parse', () => {
	assert.equal(parseCsatRating('4/5'), 4);
	assert.equal(parseCsatRating('4 / 5'), 4);
	assert.equal(parseCsatRating('4 out of 5'), 4);
	assert.equal(parseCsatRating('4 stars'), 4);
	assert.equal(parseCsatRating('1 star'), 1);
	assert.equal(parseCsatRating('rating: 3'), 3);
	assert.equal(parseCsatRating('score 5'), 5);
	assert.equal(parseCsatRating(' 5! '), 5);
	assert.equal(parseCsatRating('"4"'), 4);
});

check('glyph replies parse', () => {
	assert.equal(parseCsatRating('😍'), 5);
	assert.equal(parseCsatRating('😡'), 1);
	assert.equal(parseCsatRating('🙂 4'), 4); // the emoji_number scale style
	assert.equal(parseCsatRating('★★★'), 3);
	assert.equal(parseCsatRating('★★★★☆'), 4);
});

check('normal messages containing a 1–5 are NOT ratings', () => {
	assert.equal(parseCsatRating('Table for 4 please'), null);
	assert.equal(parseCsatRating('I have 4 questions'), null);
	assert.equal(parseCsatRating('There are 5 people'), null);
	assert.equal(parseCsatRating('My booking number is 4'), null);
	assert.equal(parseCsatRating('I need 2 licenses'), null);
	assert.equal(parseCsatRating('Can I book 3 nights?'), null);
	assert.equal(parseCsatRating('😍 but my order is late'), null);
});

check('out-of-range and non-rating numbers do not parse', () => {
	assert.equal(parseCsatRating('0'), null);
	assert.equal(parseCsatRating('6'), null);
	assert.equal(parseCsatRating('55'), null);
	assert.equal(parseCsatRating('2024'), null);
	assert.equal(parseCsatRating('4.5'), null);
	assert.equal(parseCsatRating(''), null);
	assert.equal(parseCsatRating('   '), null);
});

console.log(`\n${passed} checks passed`);
