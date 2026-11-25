/**
 * Clinic-timezone arithmetic.
 *
 * Run: node --experimental-strip-types lib/booking/timezone.test.ts
 *
 * These conversions decide what time a patient is actually given. A regression
 * here is silent in the worst way: the dashboard still renders a tidy "9:00 AM",
 * the row still exists, and the patient simply turns up an hour out. The DST
 * cases are the ones worth pinning — a working-hours rule is a wall-clock fact
 * about the clinic ("Mon–Thu 09:00–17:00"), so it must keep meaning 09:00 local
 * on both sides of a clock change rather than drifting with the offset.
 */
import assert from "node:assert/strict";

import {
  addZonedDays,
  formatWallClock,
  getZonedParts,
  isValidTimeZone,
  parseWallClock,
  startOfZonedDay,
  todayInZone,
  zonedTimeToUtc,
} from "./timezone.ts";

let passed = 0;
function check(name: string, fn: () => void) {
  fn();
  passed++;
  console.log(`  ✓ ${name}`);
}

console.log("booking timezone");

/* ── zonedTimeToUtc ──────────────────────────────────────────────────────── */

check("a fixed-offset zone resolves local time to the right instant", () => {
  // Asia/Qatar is UTC+3 all year, so 15:00 local is 12:00Z.
  assert.equal(
    zonedTimeToUtc(2026, 9, 21, 15, 0, "Asia/Qatar").toISOString(),
    "2026-09-21T12:00:00.000Z",
  );
});

check("the same wall clock is a different instant in summer and winter", () => {
  // London: BST (+1) in September, GMT (+0) in January. Identical local time,
  // one hour apart in real time — this is the whole reason the rules are stored
  // as wall clock rather than as instants.
  assert.equal(
    zonedTimeToUtc(2026, 9, 21, 15, 0, "Europe/London").toISOString(),
    "2026-09-21T14:00:00.000Z",
  );
  assert.equal(
    zonedTimeToUtc(2026, 1, 21, 15, 0, "Europe/London").toISOString(),
    "2026-01-21T15:00:00.000Z",
  );
});

check("a 09:00 rule stays 09:00 local across the spring-forward", () => {
  // 29 March 2026 is the UK clock change. A doctor who works 09:00 does so on
  // both sides of it; only the underlying instant moves.
  assert.equal(
    zonedTimeToUtc(2026, 3, 28, 9, 0, "Europe/London").toISOString(),
    "2026-03-28T09:00:00.000Z",
  );
  assert.equal(
    zonedTimeToUtc(2026, 3, 30, 9, 0, "Europe/London").toISOString(),
    "2026-03-30T08:00:00.000Z",
  );
});

check("midnight resolves to the right day, not to hour 24 of the previous", () => {
  assert.equal(
    zonedTimeToUtc(2026, 9, 21, 0, 0, "Asia/Qatar").toISOString(),
    "2026-09-20T21:00:00.000Z",
  );
});

/* ── getZonedParts ───────────────────────────────────────────────────────── */

check("weekday matches Postgres EXTRACT(DOW): Sunday is 0", () => {
  // 20 September 2026 is a Sunday, 21 September a Monday.
  assert.equal(
    getZonedParts(new Date("2026-09-20T12:00:00Z"), "Asia/Qatar").weekday,
    0,
  );
  assert.equal(
    getZonedParts(new Date("2026-09-21T12:00:00Z"), "Asia/Qatar").weekday,
    1,
  );
});

check("an instant is read on the clinic's clock, not the server's", () => {
  // 22:00Z on the 20th is already 01:00 on the 21st in Doha. Getting this wrong
  // files an appointment under the wrong day in the Today view.
  const parts = getZonedParts(new Date("2026-09-20T22:00:00Z"), "Asia/Qatar");
  assert.equal(parts.day, 21);
  assert.equal(parts.hour, 1);
});

/* ── day arithmetic ──────────────────────────────────────────────────────── */

check("startOfZonedDay uses the local day, across UTC midnight", () => {
  assert.equal(
    startOfZonedDay(new Date("2026-09-20T22:00:00Z"), "Asia/Qatar").toISOString(),
    "2026-09-20T21:00:00.000Z",
  );
});

check("addZonedDays advances calendar days, not fixed 24-hour blocks", () => {
  // Two days over the spring-forward is 47 real hours, but still two days.
  assert.equal(
    addZonedDays(new Date("2026-03-28T09:00:00Z"), 2, "Europe/London").toISOString(),
    "2026-03-30T08:00:00.000Z",
  );
});

/* ── wall-clock parsing ──────────────────────────────────────────────────── */

check("HH:MM and the HH:MM:SS a `time` column returns both parse", () => {
  assert.equal(parseWallClock("09:00"), 540);
  assert.equal(parseWallClock("17:30:00"), 1050);
  assert.equal(parseWallClock(" 08:15 "), 495);
});

check("an impossible time is rejected rather than wrapped", () => {
  assert.equal(parseWallClock("25:00"), null);
  assert.equal(parseWallClock("09:61"), null);
  assert.equal(parseWallClock("nine"), null);
  assert.equal(parseWallClock(""), null);
});

check("formatWallClock round-trips", () => {
  assert.equal(formatWallClock(540), "09:00");
  assert.equal(formatWallClock(1050), "17:30");
  assert.equal(formatWallClock(0), "00:00");
});

/* ── zone validation ─────────────────────────────────────────────────────── */

check("an unknown zone is rejected instead of throwing later", () => {
  // A typo in the settings form must not become a 500 on every availability
  // query, so the save path checks the zone up front.
  assert.equal(isValidTimeZone("Asia/Qatar"), true);
  assert.equal(isValidTimeZone("Mars/Olympus"), false);
  assert.equal(isValidTimeZone(""), false);
});

/* ── todayInZone ─────────────────────────────────────────────────────────── */

check("today is read on the clinic's clock, not UTC", () => {
  // 22:00Z on 20 September is already the 21st in Doha. A date-only floor of
  // "no earlier than today" computed in UTC would reject a block the clinic
  // considers perfectly valid for today.
  const instant = new Date("2026-09-20T22:00:00Z");
  assert.equal(todayInZone("Asia/Qatar", instant), "2026-09-21");
  assert.equal(todayInZone("UTC", instant), "2026-09-20");
  // …and the other direction: still the 20th in Los Angeles.
  assert.equal(todayInZone("America/Los_Angeles", instant), "2026-09-20");
});

check("the format is zero-padded so string comparison sorts correctly", () => {
  const instant = new Date("2026-01-05T12:00:00Z");
  assert.equal(todayInZone("UTC", instant), "2026-01-05");
  // The whole validation rests on this: lexicographic order == date order.
  assert.ok("2026-01-05" < "2026-01-06");
  assert.ok("2026-01-09" < "2026-01-10");
  assert.ok("2026-09-30" < "2026-10-01");
});

console.log(`\n${passed} timezone checks passed`);
