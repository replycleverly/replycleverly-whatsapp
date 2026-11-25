/**
 * Tests for the proration math. No test framework is configured, so this runs
 * directly on Node's built-in type stripping:
 *
 *     node lib/billing/proration.test.ts
 *
 * Exits non-zero on the first failed assertion.
 */
import assert from "node:assert/strict";

import {
  addMonthsUtc,
  computeFirstChargeProration,
  computeUpgradeTopUp,
  daysInMonth,
  fromIsoDate,
  isoDate,
  nextBillingDate,
  remainingDaysInMonth,
  toMoney,
} from "./proration.ts";

/** A UTC date at noon on the given y/m/d (month is 1-based here for clarity). */
const d = (y: number, m: number, day: number) => new Date(Date.UTC(y, m - 1, day, 12, 0, 0));

let passed = 0;
function check(name: string, fn: () => void) {
  fn();
  passed++;
  console.log(`  ✓ ${name}`);
}

console.log("proration");

// ── date helpers ──
check("daysInMonth handles 31/30/28/29-day months", () => {
  assert.equal(daysInMonth(d(2026, 1, 10)), 31);
  assert.equal(daysInMonth(d(2026, 4, 10)), 30);
  assert.equal(daysInMonth(d(2026, 2, 10)), 28);
  assert.equal(daysInMonth(d(2024, 2, 10)), 29); // leap year
});

check("remainingDaysInMonth is inclusive of the action day", () => {
  assert.equal(remainingDaysInMonth(d(2026, 1, 1)), 31); // whole month
  assert.equal(remainingDaysInMonth(d(2026, 1, 20)), 12); // 20th..31st inclusive
  assert.equal(remainingDaysInMonth(d(2026, 1, 31)), 1); // last day
});

check("nextBillingDate is the 1st of next month, incl. year rollover", () => {
  assert.equal(nextBillingDate(d(2026, 1, 20)).toISOString(), "2026-02-01T00:00:00.000Z");
  assert.equal(nextBillingDate(d(2026, 12, 15)).toISOString(), "2027-01-01T00:00:00.000Z");
});

check("toMoney rounds half-up to 2dp and floors negatives/zero", () => {
  assert.equal(toMoney(18.9677), "18.97");
  assert.equal(toMoney(19.345), "19.35");
  assert.equal(toMoney(49), "49.00");
  assert.equal(toMoney(0), "0.00");
  assert.equal(toMoney(-5), "0.00");
});

// ── first-signup proration ──
check("signup on the 1st charges the full month (no proration)", () => {
  const r = computeFirstChargeProration(99, d(2026, 1, 1));
  assert.equal(r.amount, "99.00");
  assert.equal(r.isFullMonth, true);
});

check("mid-month signup is prorated for remaining days", () => {
  // $99, Jan 20 (31 days), 12 remaining ⇒ 99*12/31 = 38.3226 ⇒ 38.32
  const r = computeFirstChargeProration(99, d(2026, 1, 20));
  assert.equal(r.amount, "38.32");
  assert.equal(r.remainingDays, 12);
  assert.equal(r.daysInMonth, 31);
  assert.equal(r.isFullMonth, false);
});

check("signup on the last day charges one day", () => {
  // $49, Apr 30 (30 days), 1 remaining ⇒ 49/30 = 1.633 ⇒ 1.63
  const r = computeFirstChargeProration(49, d(2026, 4, 30));
  assert.equal(r.amount, "1.63");
  assert.equal(r.remainingDays, 1);
});

// ── upgrade top-up ──
check("mid-cycle upgrade charges the prorated difference", () => {
  // $49→$99 on Jan 20 (31 days), 12 remaining ⇒ (99-49)*12/31 = 19.354 ⇒ 19.35
  const r = computeUpgradeTopUp(49, 99, d(2026, 1, 20));
  assert.equal(r.amount, "19.35");
  assert.equal(r.isZero, false);
});

check("downgrade / same-price charges nothing here (handled at cycle end)", () => {
  const down = computeUpgradeTopUp(99, 49, d(2026, 1, 20));
  assert.equal(down.amount, "0.00");
  assert.equal(down.isZero, true);
  const same = computeUpgradeTopUp(49, 49, d(2026, 1, 20));
  assert.equal(same.isZero, true);
});

// ── the user's worked example: $99 plan, downgrade to $49 on the 10th ──
check("user example: $99→$49 downgrade defers, next charge is full $49", () => {
  // On the 10th, requesting the downgrade charges nothing now.
  const now = computeUpgradeTopUp(99, 49, d(2026, 3, 10));
  assert.equal(now.amount, "0.00");
  // On the next 1st the renewal charges the full new price (no proration).
  const renewal = computeFirstChargeProration(49, d(2026, 4, 1));
  assert.equal(renewal.amount, "49.00");
  assert.equal(renewal.isFullMonth, true);
});

// ── calendar-month arithmetic (renewal periods) ──
check("addMonthsUtc clamps to the target month's length", () => {
  assert.equal(isoDate(addMonthsUtc(d(2026, 1, 31), 1)), "2026-02-28");
  assert.equal(isoDate(addMonthsUtc(d(2024, 1, 31), 1)), "2024-02-29"); // leap
  assert.equal(isoDate(addMonthsUtc(d(2026, 3, 15), 1)), "2026-04-15");
});

check("yearly plan: one charge covers 14 months of service", () => {
  assert.equal(isoDate(addMonthsUtc(d(2026, 7, 12), 14)), "2027-09-12");
  // Year rollover from a 1st-of-month anchor stays on the 1st.
  assert.equal(isoDate(addMonthsUtc(d(2026, 12, 1), 14)), "2028-02-01");
});

check("isoDate/fromIsoDate round-trip date-column strings", () => {
  assert.equal(isoDate(fromIsoDate("2026-07-12")), "2026-07-12");
});

console.log(`\n${passed} checks passed`);
