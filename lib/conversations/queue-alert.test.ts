/**
 * Tests for the waiting-customer alert rules — how long a wait keeps ringing
 * and which toast belongs to which conversation. No test framework is
 * configured, so this runs directly on Node's type stripping:
 *
 *     node --experimental-strip-types lib/conversations/queue-alert.test.ts
 *     npm test
 *
 * Exits non-zero on the first failed assertion.
 */
import assert from "node:assert/strict";

import {
  ALERT_STALE_AFTER_MS,
  alertedAtMs,
  pruneStaleWaits,
  queueAlertToastId,
} from "./queue-alert.ts";

const CONV_A = "0199b2c1-0000-7000-8000-00000000000a";
const CONV_B = "0199b2c1-0000-7000-8000-00000000000b";

const NOW = 1_700_000_000_000;

let passed = 0;
function check(name: string, fn: () => void) {
  fn();
  passed++;
  console.log(`  ✓ ${name}`);
}

console.log("queue-alert");

// ── how long a wait keeps ringing ──
check("a wait re-alerted within the window keeps ringing", () => {
  // The dispatcher nudges every 2 minutes; that must not read as stale.
  const waiting = new Map([[CONV_A, NOW - 2 * 60_000]]);
  assert.deepEqual(pruneStaleWaits(waiting, NOW), []);
  assert.equal(waiting.size, 1);
});

check("a wait whose nudges stopped goes quiet by itself", () => {
  // The claim/timeout frame never arrived (old worker, dropped socket): the
  // alert still has to end rather than ring forever.
  const waiting = new Map([[CONV_A, NOW - ALERT_STALE_AFTER_MS - 1]]);
  assert.deepEqual(pruneStaleWaits(waiting, NOW), [CONV_A]);
  assert.equal(waiting.size, 0);
});

check("one customer going quiet does not silence another", () => {
  const waiting = new Map([
    [CONV_A, NOW - ALERT_STALE_AFTER_MS - 1],
    [CONV_B, NOW - 1_000],
  ]);
  assert.deepEqual(pruneStaleWaits(waiting, NOW), [CONV_A]);
  assert.deepEqual([...waiting.keys()], [CONV_B]);
});

check("the staleness window is the caller's to widen", () => {
  const waiting = new Map([[CONV_A, NOW - 10 * 60_000]]);
  assert.deepEqual(pruneStaleWaits(waiting, NOW, 20 * 60_000), []);
});

// ── dating an alert ──
check("the alert's own timestamp is what freshness is measured from", () => {
  assert.equal(alertedAtMs({ convId: CONV_A, alerted_at: 1000 }, NOW), 1000);
});

check("an ISO timestamp is understood too", () => {
  const iso = "2023-11-14T22:13:20.000Z";
  assert.equal(
    alertedAtMs({ convId: CONV_A, alerted_at: iso }, NOW),
    new Date(iso).getTime(),
  );
});

check("an undated or unreadable alert counts as fresh, never dropped", () => {
  // Older worker builds send no alerted_at. Treating it as "now" keeps the
  // customer audible; the opposite would silently discard the alert.
  assert.equal(alertedAtMs({ convId: CONV_A }, NOW), NOW);
  assert.equal(alertedAtMs({ convId: CONV_A, alerted_at: "later" }, NOW), NOW);
  assert.equal(alertedAtMs({ convId: CONV_A, alerted_at: NaN }, NOW), NOW);
});

// ── toast identity ──
check("the toast is keyed per conversation so re-alerts do not stack", () => {
  // One toast per waiting customer, refreshed in place by every nudge.
  assert.equal(queueAlertToastId(CONV_A), queueAlertToastId(CONV_A));
  assert.notEqual(queueAlertToastId(CONV_A), queueAlertToastId(CONV_B));
});

console.log(`\n${passed} passed`);
