/**
 * Slot ranges and the constraint errors they produce.
 *
 * Run: node --experimental-strip-types lib/booking/slot.test.ts
 *
 * The half-open bracket is the load-bearing detail. `appointments_no_overlap`
 * rejects any two ranges that intersect, so a closed range would make every
 * back-to-back appointment collide — 3:00–3:30 and 3:30–4:00 would be declared
 * a double-booking, and the feature would look broken in a way that is very
 * hard to trace to one character.
 *
 * The parser is pinned against the exact text Postgres prints for a tstzrange
 * (space separator, bare "+00" offset), verified against a real server.
 */
import assert from "node:assert/strict";

import {
  buildIdempotencyKey,
  isDuplicateBooking,
  isOverlapViolation,
  parseSlotRange,
  slotEndFor,
  toSlotRange,
} from "./slot.ts";

let passed = 0;
function check(name: string, fn: () => void) {
  fn();
  passed++;
  console.log(`  ✓ ${name}`);
}

console.log("booking slot ranges");

/* ── building ────────────────────────────────────────────────────────────── */

check("a slot is written half-open so back-to-back times do not collide", () => {
  const range = toSlotRange(
    new Date("2026-09-21T12:00:00Z"),
    new Date("2026-09-21T12:30:00Z"),
  );
  assert.equal(range, "[2026-09-21T12:00:00.000Z,2026-09-21T12:30:00.000Z)");
  assert.ok(range.startsWith("["), "lower bound is inclusive");
  assert.ok(range.endsWith(")"), "upper bound is EXCLUSIVE");
});

check("slotEndFor applies the calendar's appointment length", () => {
  assert.equal(
    slotEndFor(new Date("2026-09-21T12:00:00Z"), 30).toISOString(),
    "2026-09-21T12:30:00.000Z",
  );
  assert.equal(
    slotEndFor(new Date("2026-09-21T12:00:00Z"), 45).toISOString(),
    "2026-09-21T12:45:00.000Z",
  );
});

/* ── parsing ─────────────────────────────────────────────────────────────── */

check("the exact text Postgres prints for a tstzrange round-trips", () => {
  // Captured from a live server: quoted bounds, a space separator, and a bare
  // two-digit offset that Date() will not accept unaided.
  const parsed = parseSlotRange(
    '["2026-09-21 12:00:00+00","2026-09-21 12:30:00+00")',
  );
  assert.ok(parsed);
  assert.equal(parsed.startsAt.toISOString(), "2026-09-21T12:00:00.000Z");
  assert.equal(parsed.endsAt.toISOString(), "2026-09-21T12:30:00.000Z");
});

check("a non-UTC offset is honoured rather than silently read as UTC", () => {
  const parsed = parseSlotRange(
    '["2026-09-21 15:00:00+03","2026-09-21 15:30:00+03")',
  );
  assert.ok(parsed);
  assert.equal(parsed.startsAt.toISOString(), "2026-09-21T12:00:00.000Z");
});

check("what we write is what we can read back", () => {
  const startsAt = new Date("2026-09-21T12:00:00Z");
  const parsed = parseSlotRange(toSlotRange(startsAt, slotEndFor(startsAt, 30)));
  assert.ok(parsed);
  assert.equal(parsed.startsAt.getTime(), startsAt.getTime());
});

check("a malformed range yields null instead of throwing", () => {
  // One bad row must not take down a whole day's list.
  assert.equal(parseSlotRange(null), null);
  assert.equal(parseSlotRange(""), null);
  assert.equal(parseSlotRange("empty"), null);
  assert.equal(parseSlotRange('["not-a-date","also-not")'), null);
});

/* ── idempotency ─────────────────────────────────────────────────────────── */

check("one conversation retrying the same slot produces one key", () => {
  const args = {
    conversationId: "conv-1",
    calendarId: "cal-1",
    startsAt: new Date("2026-09-21T12:00:00Z"),
  };
  assert.equal(buildIdempotencyKey(args), buildIdempotencyKey({ ...args }));
});

check("a different slot in the same conversation is a different booking", () => {
  const a = buildIdempotencyKey({
    conversationId: "conv-1",
    calendarId: "cal-1",
    startsAt: new Date("2026-09-21T12:00:00Z"),
  });
  const b = buildIdempotencyKey({
    conversationId: "conv-1",
    calendarId: "cal-1",
    startsAt: new Date("2026-09-21T12:30:00Z"),
  });
  assert.notEqual(a, b);
});

check("a manual booking with no conversation keys off the calendar", () => {
  const key = buildIdempotencyKey({
    calendarId: "cal-1",
    startsAt: new Date("2026-09-21T12:00:00Z"),
  });
  assert.ok(key.startsWith("cal:cal-1@"));
});

/* ── constraint errors ───────────────────────────────────────────────────── */

check("the overlap and duplicate errors are told apart by SQLSTATE", () => {
  // 23P01 means somebody took the slot first; 23505 means this same booking was
  // submitted twice. They get different messages, so they must not be conflated.
  assert.equal(isOverlapViolation({ code: "23P01" }), true);
  assert.equal(isOverlapViolation({ code: "23505" }), false);
  assert.equal(isDuplicateBooking({ code: "23505" }), true);
  assert.equal(isDuplicateBooking({ code: "23P01" }), false);
});

check("the SQLSTATE is found on Drizzle's wrapped error", () => {
  // Drizzle throws a DrizzleQueryError whose `cause` is the PostgresError. The
  // code lives on the cause, and reading it off the wrapper is what turned
  // every constraint hit into a generic "please try again".
  const wrapped = new Error("Failed query: insert …", {
    cause: { code: "23P01", constraint_name: "appointments_no_overlap" },
  });
  assert.equal(isOverlapViolation(wrapped), true);
  assert.equal(isDuplicateBooking(wrapped), false);
  const duplicate = new Error("Failed query", { cause: { code: "23505" } });
  assert.equal(isDuplicateBooking(duplicate), true);
});

check("a non-Postgres error is not mistaken for a taken slot", () => {
  assert.equal(isOverlapViolation(new Error("network down")), false);
  assert.equal(isOverlapViolation(null), false);
  assert.equal(isOverlapViolation(undefined), false);
  assert.equal(isDuplicateBooking("nope"), false);
});

console.log(`\n${passed} slot checks passed`);
