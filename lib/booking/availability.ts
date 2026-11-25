import "server-only";

import { and, eq, inArray, sql } from "drizzle-orm";

import { getDb } from "@/lib/db";
import {
  appointmentAvailabilityRules,
  appointmentExceptions,
  appointments,
} from "@/lib/db/booking-schema";

import { checkSlotPolicy } from "./eligibility";
import { parseSlotRange } from "./slot";
import {
  addZonedDays,
  getZonedParts,
  parseWallClock,
  startOfZonedDay,
  zonedTimeToUtc,
} from "./timezone";
import type { AvailableSlot, ResourceCalendar } from "./types";

/**
 * Free slots are COMPUTED, never stored.
 *
 * availability = recurring rules − exceptions − appointments that hold time
 *
 * The temptation is to materialise this into a slots table so it can be indexed
 * and handed straight to the model. Don't: a stored "Sep 21 15:00 is free" is
 * false the moment somebody books it, and the AI will quote it to a customer
 * with complete confidence. The whole point of the schema is that only
 * commitments are rows.
 *
 * Reading the rules in the calendar's own timezone is what makes "09:00–17:00"
 * survive a DST change — the rule is a wall-clock fact about the clinic, and
 * only becomes an instant at the moment it is projected onto a date.
 */

const MAX_DAYS_PER_QUERY = 60;

export type AvailabilityWindow = {
  /** Inclusive start instant of the search window. */
  from: Date;
  /** Exclusive end instant. */
  to: Date;
};

/**
 * Slots a calendar can still take between `from` and `to`.
 *
 * Only `hold` and `confirmed` appointments remove time — a cancelled or
 * no-show booking frees its slot immediately, which is the same rule the
 * exclusion constraint applies, deliberately duplicated here so the offered
 * list and the constraint cannot disagree. `provider_sync` rows DO remove time:
 * they are somebody's real commitment even though they are not our booking.
 */
export async function computeAvailableSlots(
  calendar: ResourceCalendar,
  resourceId: string,
  window: AvailabilityWindow,
  now: Date = new Date(),
): Promise<AvailableSlot[]> {
  const activeRules = calendar.rules.filter((rule) => rule.isActive);
  if (activeRules.length === 0) return [];

  const db = getDb();

  const [busyRows, exceptionRows] = await Promise.all([
    db
      .select({ slot: appointments.slot })
      .from(appointments)
      .where(
        and(
          eq(appointments.calendarId, calendar.id),
          sql`${appointments.status} in ('hold', 'confirmed')`,
          // An EXPIRED hold does not block anything. Its slot belongs to whoever
          // asks next, and this read says so immediately — without waiting for a
          // sweeper to write the row back. The exclusion constraint cannot make
          // this distinction itself (an index predicate must be IMMUTABLE, so it
          // cannot call now()), which is why the write path releases stale holds
          // in the same transaction as the insert. Between them, an abandoned
          // conversation never costs anybody a bookable slot.
          sql`(${appointments.status} <> 'hold' or ${appointments.holdExpiresAt} > now())`,
          sql`${appointments.slot} && tstzrange(${window.from.toISOString()}, ${window.to.toISOString()}, '[)')`,
        ),
      ),
    db
      .select({ period: appointmentExceptions.period })
      .from(appointmentExceptions)
      .where(
        and(
          eq(appointmentExceptions.calendarId, calendar.id),
          sql`${appointmentExceptions.period} && tstzrange(${window.from.toISOString()}, ${window.to.toISOString()}, '[)')`,
        ),
      ),
  ]);

  const blocked: Array<{ startsAt: Date; endsAt: Date }> = [];
  for (const raw of [
    ...busyRows.map((row) => row.slot),
    ...exceptionRows.map((row) => row.period),
  ]) {
    const parsed = parseSlotRange(raw);
    if (parsed) blocked.push(parsed);
  }

  const slots: AvailableSlot[] = [];
  const slotMs = calendar.slotMinutes * 60_000;

  // Walk day by day in the CLINIC's zone, so a rule lands on the right local
  // date even when the window straddles midnight UTC.
  let cursor = startOfZonedDay(window.from, calendar.timezone);
  let guard = 0;

  while (cursor.getTime() < window.to.getTime() && guard < MAX_DAYS_PER_QUERY) {
    guard += 1;
    const day = getZonedParts(cursor, calendar.timezone);

    for (const rule of activeRules) {
      if (rule.weekday !== day.weekday) continue;

      const startMinutes = parseWallClock(rule.startTime);
      const endMinutes = parseWallClock(rule.endTime);
      if (startMinutes === null || endMinutes === null) continue;
      if (endMinutes <= startMinutes) continue;

      for (
        let minute = startMinutes;
        minute + calendar.slotMinutes <= endMinutes;
        minute += calendar.slotMinutes
      ) {
        const startsAt = zonedTimeToUtc(
          day.year,
          day.month,
          day.day,
          Math.floor(minute / 60),
          minute % 60,
          calendar.timezone,
        );
        const endsAt = new Date(startsAt.getTime() + slotMs);

        if (startsAt < window.from || endsAt > window.to) continue;

        // The same policy the confirm step re-runs, applied at offer time so a
        // slot inside the minimum-notice window is never shown at all.
        if (!checkSlotPolicy(startsAt, calendar, now).allowed) continue;

        if (overlapsAny(startsAt, endsAt, blocked)) continue;

        slots.push({
          calendarId: calendar.id,
          resourceId,
          startsAt: startsAt.toISOString(),
          endsAt: endsAt.toISOString(),
        });
      }
    }

    cursor = addZonedDays(cursor, 1, calendar.timezone);
  }

  slots.sort((a, b) => a.startsAt.localeCompare(b.startsAt));
  return slots;
}

/** Half-open overlap: [a,b) and [c,d) collide iff a < d and c < b. */
function overlapsAny(
  startsAt: Date,
  endsAt: Date,
  blocked: Array<{ startsAt: Date; endsAt: Date }>,
): boolean {
  return blocked.some(
    (busy) => startsAt < busy.endsAt && busy.startsAt < endsAt,
  );
}

/**
 * Whether a specific instant is a legitimate slot start for this calendar.
 *
 * This is what a manual booking is validated against: a time the operator typed
 * must land on the same grid the offered slots came from, or the schedule grows
 * appointments at 14:07 that no rule can ever reproduce.
 */
export async function isOfferableSlot(
  calendar: ResourceCalendar,
  resourceId: string,
  startsAt: Date,
  now: Date = new Date(),
): Promise<boolean> {
  const endsAt = new Date(startsAt.getTime() + calendar.slotMinutes * 60_000);
  const slots = await computeAvailableSlots(
    calendar,
    resourceId,
    { from: startsAt, to: endsAt },
    now,
  );

  return slots.some((slot) => slot.startsAt === startsAt.toISOString());
}

/** Load the rules for a set of calendars, grouped by calendar id. */
export async function loadRulesByCalendar(
  calendarIds: string[],
): Promise<Map<string, ResourceCalendar["rules"]>> {
  const grouped = new Map<string, ResourceCalendar["rules"]>();
  if (calendarIds.length === 0) return grouped;

  const db = getDb();
  const rows = await db
    .select()
    .from(appointmentAvailabilityRules)
    .where(inArray(appointmentAvailabilityRules.calendarId, calendarIds))
    .orderBy(
      appointmentAvailabilityRules.weekday,
      appointmentAvailabilityRules.startTime,
    );

  for (const row of rows) {
    const list = grouped.get(row.calendarId) ?? [];
    list.push({
      id: row.id,
      weekday: row.weekday,
      startTime: row.startTime,
      endTime: row.endTime,
      isActive: row.isActive,
    });
    grouped.set(row.calendarId, list);
  }

  return grouped;
}

/**
 * Load the blocks for a set of calendars, grouped by calendar id, with a count
 * of the appointments already sitting inside each one.
 *
 * Only periods that have not fully passed are returned. Old blocks stay in the
 * table as a record of what happened, but showing last year's leave in the
 * editor would bury the two rows that still matter.
 *
 * The conflict count is the honest part of this feature: blocking time does NOT
 * cancel bookings already made inside it. Postgres will happily hold both, and
 * the person arriving for a 3pm on the doctor's first day of leave has no idea.
 * The count is what lets the UI say so.
 */
export async function loadExceptionsByCalendar(
  calendarIds: string[],
): Promise<Map<string, ResourceCalendar["exceptions"]>> {
  const grouped = new Map<string, ResourceCalendar["exceptions"]>();
  if (calendarIds.length === 0) return grouped;

  const db = getDb();
  const rows = await db
    .select({
      id: appointmentExceptions.id,
      calendarId: appointmentExceptions.calendarId,
      period: appointmentExceptions.period,
      reason: appointmentExceptions.reason,
      conflicts: sql<number>`(
        select count(*)::int
          from ${appointments} a
         where a.calendar_id = ${appointmentExceptions.calendarId}
           and a.status in ('hold', 'confirmed')
           and a.slot && ${appointmentExceptions.period}
      )`.as("conflicts"),
    })
    .from(appointmentExceptions)
    .where(
      and(
        inArray(appointmentExceptions.calendarId, calendarIds),
        sql`upper(${appointmentExceptions.period}) > now()`,
      ),
    )
    .orderBy(sql`lower(${appointmentExceptions.period})`);

  for (const row of rows) {
    const parsed = parseSlotRange(row.period);
    if (!parsed) continue;

    const list = grouped.get(row.calendarId) ?? [];
    list.push({
      id: row.id,
      startsAt: parsed.startsAt.toISOString(),
      endsAt: parsed.endsAt.toISOString(),
      reason: row.reason,
      conflictingAppointments: row.conflicts ?? 0,
    });
    grouped.set(row.calendarId, list);
  }

  return grouped;
}

/** The window the Booking screens ask about: today through `days` ahead. */
export function windowForDays(
  days: number,
  timeZone: string,
  now: Date = new Date(),
): AvailabilityWindow {
  const from = startOfZonedDay(now, timeZone);
  return { from, to: addZonedDays(from, days, timeZone) };
}
