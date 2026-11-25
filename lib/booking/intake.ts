import "server-only";

import { and, eq, lt, sql } from "drizzle-orm";

import { getDb, isDbConfigured } from "@/lib/db";
import { appointments } from "@/lib/db/booking-schema";

import { computeAvailableSlots, isOfferableSlot } from "./availability";
import { AI_ACTOR, recordAppointmentEvent, type BookingActor } from "./events";
import {
  checkBookingGate,
  checkResourceEligibility,
  checkSlotPolicy,
  OUTSIDE_AVAILABILITY_REASON,
  SLOT_TAKEN_REASON,
} from "./eligibility";
import { getBookableResources } from "./queries";
import {
  buildIdempotencyKey,
  isDuplicateBooking,
  isOverlapViolation,
  slotEndFor,
  toSlotRange,
} from "./slot";
import type { AvailableSlot, BookableResource } from "./types";
import { addZonedDays, getZonedParts, startOfZonedDay } from "./timezone";

/**
 * The MACHINE-facing booking path: what the chat worker calls on behalf of a
 * website visitor, as opposed to lib/booking/actions.ts which is the
 * dashboard's session-authenticated path.
 *
 * ── Why this is a separate module rather than another server action
 *
 * The server actions resolve a signed-in user and check `appointment.manage`.
 * A visitor in the widget has no session and no permission, so that path can
 * never serve them. What authenticates here is the WORKER (a shared secret at
 * the route), and what scopes the request is the teamId the worker resolved
 * from the widget token. Neither is a person.
 *
 * That makes the business rules more important, not less: everything a visitor
 * can reach still passes checkBookingGate, checkResourceEligibility and
 * checkSlotPolicy, and the final authority on a double-booking remains the
 * `appointments_no_overlap` exclusion constraint. This module reuses those
 * functions rather than reimplementing them — one booking rule, called from two
 * transports. A second copy in the worker would drift, and a drifted booking
 * rule writes wrong appointments.
 *
 * ── The hold
 *
 * A chat booking is written `hold` with an expiry, not `confirmed`. The gap
 * between "here are three times" and "yes, the 3pm one" is real conversation
 * time, and during it the slot must be off the market or two visitors get the
 * same one. `confirmBooking` then promotes it. Nothing here promises a patient
 * anything until that second call.
 */

/** How long a slot is held while the customer decides. */
export const HOLD_MINUTES = 10;

/** How far ahead the AI looks when offering times. */
const DEFAULT_OFFER_DAYS = 14;

/** How many slots are offered at once. Three chips, not a calendar grid. */
const DEFAULT_OFFER_LIMIT = 3;

export type OfferedResource = {
  resourceId: string;
  displayName: string;
  specialty: string | null;
  timezone: string;
  slots: AvailableSlot[];
};

/**
 * A day the customer asked for, resolved per calendar in the clinic's zone:
 *   weekday    0 = Sunday … 6 = Saturday — the next such day, today included
 *   dayOffset  0 = today, 1 = tomorrow, …
 *   weekOffset 1 = next week (weeks start on Sunday, the Gulf working week).
 *              With a weekday: that day in that week ("Monday next week").
 *              Alone: the whole of that week ("anything next week").
 * weekday wins over dayOffset when both are given.
 */
export type RequestedDay = { weekday?: number | null; dayOffset?: number | null; weekOffset?: number | null };

export type OfferResult =
  | { ok: true; resources: OfferedResource[] }
  | { ok: false; reason: string; code: string };

export type HoldResult =
  | {
      ok: true;
      appointmentId: string;
      startsAt: string;
      endsAt: string;
      timezone: string;
      resourceName: string;
      holdExpiresAt: string;
    }
  | { ok: false; reason: string; code: string };

/**
 * Times this business can offer, optionally narrowed to one person or one
 * specialty.
 *
 * Read-only and side-effect free. Only ELIGIBLE resources are considered, so a
 * paused or removed person is never mentioned to a customer in the first place
 * — the AI cannot offer what it is never shown, which is cheaper and far more
 * reliable than asking a prompt not to.
 */
export async function offerSlots(input: {
  teamId: string;
  resourceId?: string | null;
  specialty?: string | null;
  days?: number;
  limitPerResource?: number;
  /** "Anything on Tuesday?" — offer that day only, not the next fortnight. */
  requestedDay?: RequestedDay | null;
  now?: Date;
}): Promise<OfferResult> {
  if (!isDbConfigured()) {
    return { ok: false, reason: UNAVAILABLE, code: "unavailable" };
  }

  const gate = await checkBookingGate(input.teamId);
  if (!gate.allowed) {
    return { ok: false, reason: gate.reason, code: gate.code };
  }

  const now = input.now ?? new Date();
  const days = clampDays(input.days);
  const limit = Math.max(1, Math.min(input.limitPerResource ?? DEFAULT_OFFER_LIMIT, 10));

  const candidates = (await getBookableResources(input.teamId)).filter(
    (resource) => matchesRequest(resource, input.resourceId, input.specialty),
  );

  const eligible = candidates.filter(
    (resource) =>
      checkResourceEligibility(
        { isActive: resource.isActive, isDeleted: resource.isDeleted },
        resource.calendar ? { isActive: resource.calendar.isActive } : null,
      ).allowed,
  );

  if (eligible.length === 0) {
    // Deliberately the same message whether nobody matched or everybody who
    // matched is paused: a customer does not need to know which, and naming
    // which staff are unavailable is not ours to disclose.
    return { ok: false, reason: NO_MATCH, code: "no_resource" };
  }

  const resources: OfferedResource[] = [];
  for (const resource of eligible) {
    const calendar = resource.calendar!;
    // The window is per calendar because "Tuesday" is Tuesday on the clinic's
    // clock, and two calendars in one business may sit in different zones.
    const window = resolveOfferWindow(now, days, calendar.timezone, input.requestedDay);
    const slots = await computeAvailableSlots(
      calendar,
      resource.id,
      window,
      now,
    );

    if (slots.length === 0) continue;

    resources.push({
      resourceId: resource.id,
      displayName: resource.displayName,
      specialty: resource.specialty,
      timezone: calendar.timezone,
      slots: slots.slice(0, limit),
    });
  }

  if (resources.length === 0) {
    return { ok: false, reason: NO_TIMES, code: "outside_availability" };
  }

  return { ok: true, resources };
}

/**
 * Take a slot off the market while the customer confirms.
 *
 * Every check runs AGAIN here even though offerSlots just ran them, because
 * conversation time has passed: a two-hour minimum notice can expire mid-chat,
 * somebody else can take the slot, and the business can switch booking off.
 * The exclusion constraint settles the race the checks cannot.
 */
export async function holdSlot(input: {
  teamId: string;
  resourceId: string;
  startsAt: string;
  conversationId?: string | null;
  contactId?: string | null;
  /** Who is deciding: the AI in chat (default), or the customer through the public API. */
  bookedBy?: "ai" | "customer";
  now?: Date;
}): Promise<HoldResult> {
  const gate = await checkBookingGate(input.teamId);
  if (!gate.allowed) {
    return { ok: false, reason: gate.reason, code: gate.code };
  }

  const startsAt = new Date(input.startsAt);
  if (Number.isNaN(startsAt.getTime())) {
    return { ok: false, reason: NO_TIMES, code: "outside_availability" };
  }

  const resources = await getBookableResources(input.teamId);
  const resource = resources.find((item) => item.id === input.resourceId);

  const eligibility = checkResourceEligibility(
    resource
      ? { isActive: resource.isActive, isDeleted: resource.isDeleted }
      : null,
    resource?.calendar ? { isActive: resource.calendar.isActive } : null,
  );
  if (!eligibility.allowed) {
    return { ok: false, reason: eligibility.reason, code: eligibility.code };
  }

  const calendar = resource!.calendar!;
  const now = input.now ?? new Date();

  const policy = checkSlotPolicy(startsAt, calendar, now);
  if (!policy.allowed) {
    return { ok: false, reason: policy.reason, code: policy.code };
  }

  if (!(await isOfferableSlot(calendar, resource!.id, startsAt, now))) {
    return {
      ok: false,
      reason: OUTSIDE_AVAILABILITY_REASON,
      code: "outside_availability",
    };
  }

  const endsAt = slotEndFor(startsAt, calendar.slotMinutes);
  const holdExpiresAt = new Date(now.getTime() + HOLD_MINUTES * 60_000);
  const db = getDb();

  try {
    const [created] = await db.transaction(async (tx) => {
      // Free abandoned holds on THIS calendar before taking the slot.
      //
      // An expired hold is nobody's booking, but it still satisfies the
      // exclusion constraint's predicate, so it would block this insert. The
      // constraint cannot skip expired rows itself — an index predicate must be
      // IMMUTABLE and `now()` is not — so the staleness has to be written away,
      // and doing it HERE means it happens on the one path that cares, in the
      // same transaction, with no dependency on a scheduler existing.
      //
      // The cron sweeper still runs, but only as housekeeping for calendars
      // nobody has asked about. Correctness does not wait for it.
      await tx
        .update(appointments)
        .set({
          status: "cancelled",
          cancelledAt: now,
          cancellationReason: "Hold expired",
        })
        .where(
          and(
            eq(appointments.calendarId, calendar.id),
            eq(appointments.status, "hold"),
            lt(appointments.holdExpiresAt, now),
          ),
        );

      return tx
        .insert(appointments)
        .values({
        teamId: input.teamId,
        calendarId: calendar.id,
        contactId: input.contactId ?? null,
        conversationId: input.conversationId ?? null,
        bookedBy: input.bookedBy ?? "ai",
        origin: "replycleverly",
        slot: toSlotRange(startsAt, endsAt),
        status: "hold",
        holdExpiresAt,
        idempotencyKey: buildIdempotencyKey({
          conversationId: input.conversationId,
          calendarId: calendar.id,
          startsAt,
        }),
      })
        .returning({ id: appointments.id });
    });

    if (!created) {
      return { ok: false, reason: UNAVAILABLE, code: "unavailable" };
    }

    return {
      ok: true,
      appointmentId: created.id,
      startsAt: startsAt.toISOString(),
      endsAt: endsAt.toISOString(),
      timezone: calendar.timezone,
      resourceName: resource!.displayName,
      holdExpiresAt: holdExpiresAt.toISOString(),
    };
  } catch (error) {
    if (isOverlapViolation(error)) {
      return { ok: false, reason: SLOT_TAKEN_REASON, code: "slot_taken" };
    }
    if (isDuplicateBooking(error)) {
      // The same conversation asked for the same slot twice — a double tap or a
      // replayed frame. Hand back the hold it already has rather than refusing;
      // from the customer's side nothing went wrong.
      const existing = await findHoldByIdempotency(
        input.teamId,
        buildIdempotencyKey({
          conversationId: input.conversationId,
          calendarId: calendar.id,
          startsAt,
        }),
      );
      if (existing) {
        return {
          ok: true,
          appointmentId: existing.id,
          startsAt: startsAt.toISOString(),
          endsAt: endsAt.toISOString(),
          timezone: calendar.timezone,
          resourceName: resource!.displayName,
          holdExpiresAt: (existing.holdExpiresAt ?? holdExpiresAt).toISOString(),
        };
      }
      return { ok: false, reason: SLOT_TAKEN_REASON, code: "slot_taken" };
    }

    console.error("[booking] hold failed", error);
    return { ok: false, reason: UNAVAILABLE, code: "unavailable" };
  }
}

/**
 * Promote a hold to a real appointment once the customer has said yes and
 * given their details.
 *
 * Only a LIVE hold can be confirmed. One that lapsed while the customer was
 * typing has already had its slot returned to the pool and possibly taken, so
 * confirming it would resurrect a booking over somebody else's — the predicate
 * refuses it and the caller re-offers.
 */
export async function confirmBooking(input: {
  teamId: string;
  appointmentId: string;
  patientName?: string | null;
  patientEmail?: string | null;
  patientPhone?: string | null;
  notes?: string | null;
  contactId?: string | null;
  /** Who is booking, for the reports: the AI in chat (default) or an API key. */
  actor?: BookingActor;
  now?: Date;
}): Promise<{ ok: true } | { ok: false; reason: string; code: string }> {
  const gate = await checkBookingGate(input.teamId);
  if (!gate.allowed) {
    return { ok: false, reason: gate.reason, code: gate.code };
  }

  const now = input.now ?? new Date();
  const db = getDb();

  const result = await db.transaction(async (tx) => {
    const confirmed = await tx
      .update(appointments)
      .set({
        status: "confirmed",
        holdExpiresAt: null,
        patientName: input.patientName?.trim() || null,
        patientEmail: input.patientEmail?.trim() || null,
        patientPhone: input.patientPhone?.trim() || null,
        notes: input.notes?.trim() || null,
        ...(input.contactId ? { contactId: input.contactId } : {}),
      })
      .where(
        and(
          eq(appointments.id, input.appointmentId),
          eq(appointments.teamId, input.teamId),
          eq(appointments.status, "hold"),
          sql`${appointments.holdExpiresAt} > ${now.toISOString()}`,
        ),
      )
      .returning({ id: appointments.id, calendarId: appointments.calendarId });

    for (const row of confirmed) {
      await recordAppointmentEvent(tx, {
        teamId: input.teamId,
        appointmentId: row.id,
        calendarId: row.calendarId,
        eventType: "booked",
        actor: input.actor ?? AI_ACTOR,
        occurredAt: now,
      });
    }
    return confirmed;
  });

  if (result.length === 0) {
    return { ok: false, reason: HOLD_LAPSED, code: "slot_taken" };
  }

  return { ok: true };
}

/** Give a held slot back without confirming — the customer changed their mind. */
export async function releaseHold(
  teamId: string,
  appointmentId: string,
): Promise<void> {
  const db = getDb();
  await db
    .update(appointments)
    .set({
      status: "cancelled",
      cancelledAt: new Date(),
      cancellationReason: "Released",
    })
    .where(
      and(
        eq(appointments.id, appointmentId),
        eq(appointments.teamId, teamId),
        eq(appointments.status, "hold"),
      ),
    );
}

async function findHoldByIdempotency(
  teamId: string,
  idempotencyKey: string,
): Promise<{ id: string; holdExpiresAt: Date | null } | null> {
  const db = getDb();
  const [row] = await db
    .select({
      id: appointments.id,
      holdExpiresAt: appointments.holdExpiresAt,
    })
    .from(appointments)
    .where(
      and(
        eq(appointments.teamId, teamId),
        eq(appointments.idempotencyKey, idempotencyKey),
        eq(appointments.status, "hold"),
      ),
    )
    .limit(1);

  return row ?? null;
}

/**
 * The range to search. Without a requested day: from now for `days`. With one:
 * that single local day, starting at now when the day is today (the past half
 * of today is not on offer).
 */
function resolveOfferWindow(
  now: Date,
  days: number,
  timeZone: string,
  requested?: RequestedDay | null,
): { from: Date; to: Date } {
  const weekday =
    typeof requested?.weekday === "number" && requested.weekday >= 0 && requested.weekday <= 6
      ? Math.floor(requested.weekday)
      : null;
  const dayOffset =
    weekday === null && typeof requested?.dayOffset === "number" && requested.dayOffset >= 0
      ? Math.min(Math.floor(requested.dayOffset), 365)
      : null;
  const weekOffset =
    typeof requested?.weekOffset === "number" && requested.weekOffset >= 1
      ? Math.min(Math.floor(requested.weekOffset), 8)
      : null;

  if (weekday === null && dayOffset === null && weekOffset === null) {
    return { from: now, to: new Date(now.getTime() + days * 24 * 60 * 60_000) };
  }

  const today = startOfZonedDay(now, timeZone);
  const todayWeekday = getZonedParts(now, timeZone).weekday;

  if (weekOffset !== null) {
    // Days from today to the Sunday that starts the requested week.
    const weekStart = 7 - todayWeekday + 7 * (weekOffset - 1);
    if (weekday === null) {
      return { from: addZonedDays(today, weekStart, timeZone), to: addZonedDays(today, weekStart + 7, timeZone) };
    }
    const offset = weekStart + weekday;
    return { from: addZonedDays(today, offset, timeZone), to: addZonedDays(today, offset + 1, timeZone) };
  }

  const offset =
    weekday !== null
      ? (weekday - todayWeekday + 7) % 7
      : dayOffset!;
  const dayStart = addZonedDays(today, offset, timeZone);
  const dayEnd = addZonedDays(today, offset + 1, timeZone);
  return { from: dayStart > now ? dayStart : now, to: dayEnd };
}

function matchesRequest(
  resource: BookableResource,
  resourceId?: string | null,
  specialty?: string | null,
): boolean {
  if (resourceId) return resource.id === resourceId;
  if (!specialty) return true;

  const wanted = specialty.trim().toLowerCase();
  if (!wanted) return true;

  // Loose contains rather than equality: a customer says "ear doctor" and the
  // model rewrites it to "ENT", but a clinic may have typed "ENT (Paediatric)".
  // The match only decides who is OFFERED; the booking itself resolves by id.
  const actual = resource.specialty?.trim().toLowerCase() ?? "";
  return actual.includes(wanted) || wanted.includes(actual);
}

function clampDays(days?: number): number {
  if (!days || !Number.isFinite(days)) return DEFAULT_OFFER_DAYS;
  return Math.max(1, Math.min(Math.floor(days), 60));
}

const UNAVAILABLE =
  "We can't check appointment times at the moment. Please contact us directly and we'll book you in.";

const NO_MATCH =
  "We don't have anyone available for that at the moment. Please contact us directly and we'll help.";

const NO_TIMES =
  "There are no open times in the next couple of weeks. Please contact us directly and we'll find you something.";

const HOLD_LAPSED =
  "That time was only held for a few minutes and has been released. Let me find you another.";

/* ─────────────────────────── Managing an existing booking ───────────────────────────
 *
 * "I have an appointment today at 8, can you move it?" The chat worker cannot
 * know which booking that is, so the dashboard finds it: the customer is
 * whoever this conversation's contact is, or whoever this visitor was in an
 * earlier conversation, or whoever booked with the phone / email they just
 * typed. Only LIVE, UPCOMING bookings are candidates — a cancelled or past
 * appointment is history, not something to move.
 */

export type CustomerAppointment = {
  appointmentId: string;
  resourceId: string;
  resourceName: string;
  specialty: string | null;
  timezone: string;
  startsAt: string;
  endsAt: string;
  status: "hold" | "confirmed";
  patientName: string | null;
};

function digitsOf(value: string | null | undefined): string | null {
  const digits = (value ?? "").replace(/\D/g, "");
  return digits.length >= 7 ? digits : null;
}

export async function findCustomerAppointments(input: {
  teamId: string;
  contactId?: string | null;
  visitorId?: string | null;
  phone?: string | null;
  email?: string | null;
  now?: Date;
}): Promise<CustomerAppointment[]> {
  if (!isDbConfigured()) return [];

  const now = input.now ?? new Date();
  const phone = digitsOf(input.phone);
  const email = input.email?.trim().toLowerCase() || null;
  const contactId = input.contactId?.trim() || null;
  const visitorId = input.visitorId?.trim() || null;
  if (!phone && !email && !contactId && !visitorId) return [];

  // Any one identity is enough; the worker sends whatever it has. The
  // visitor match goes through the appointment's own conversation, which is
  // how a returning visitor who never gave a phone is still recognised.
  // Raw column references, not the Drizzle columns: the query below aliases
  // the table as `a`, and a Drizzle column renders as "appointments"."…",
  // which Postgres rejects against that alias.
  const identity = sql.join(
    [
      ...(contactId ? [sql`a.contact_id = ${contactId}`] : []),
      ...(phone ? [sql`regexp_replace(coalesce(a.patient_phone, ''), '\\D', '', 'g') = ${phone}`] : []),
      ...(email ? [sql`lower(a.patient_email) = ${email}`] : []),
      ...(visitorId
        ? [
            sql`a.conversation_id in (
              select id from conversations where team_id = ${input.teamId} and visitor_id = ${visitorId}
            )`,
          ]
        : []),
    ],
    sql` or `,
  );

  const db = getDb();
  const rows = await db.execute(sql`
    select a.id, a.status, a.patient_name,
           lower(a.slot) as starts_at, upper(a.slot) as ends_at,
           r.id as resource_id, r.display_name as resource_name, r.specialty,
           c.timezone
    from appointments a
    join appointment_calendars c on c.id = a.calendar_id
    join appointment_resources r on r.id = c.resource_id and r.is_deleted = false
    where a.team_id = ${input.teamId}
      and a.status in ('hold', 'confirmed')
      and a.origin = 'replycleverly'
      and upper(a.slot) > ${now.toISOString()}
      and (${identity})
    order by lower(a.slot) asc
    limit 5
  `);

  return (rows as unknown as Array<Record<string, unknown>>).map((row) => ({
    appointmentId: String(row.id),
    resourceId: String(row.resource_id),
    resourceName: String(row.resource_name),
    specialty: (row.specialty as string | null) ?? null,
    timezone: String(row.timezone),
    startsAt: new Date(String(row.starts_at)).toISOString(),
    endsAt: new Date(String(row.ends_at)).toISOString(),
    status: row.status as "hold" | "confirmed",
    patientName: (row.patient_name as string | null) ?? null,
  }));
}

const NOT_FOUND_REASON = "I couldn't find that booking. It may already have been changed.";

/**
 * Cancel on the customer's say-so. Not gated by the booking switch: a
 * business that has stopped TAKING bookings must still let a customer give
 * one back. Only a live row moves; a second "cancel" is a no-op that says so.
 */
export async function cancelCustomerAppointment(input: {
  teamId: string;
  appointmentId: string;
  /** Recorded on the row; defaults to the chat wording. */
  reason?: string;
  /** Who is cancelling, for the reports: the AI in chat (default) or an API key. */
  actor?: BookingActor;
}): Promise<{ ok: true } | { ok: false; reason: string; code: string }> {
  const db = getDb();
  const cancelledAt = new Date();
  const result = await db.transaction(async (tx) => {
    // Read the status the row had BEFORE this cancel: only a confirmed booking
    // counts as a cancellation in the reports, a hold never was one.
    const [before] = await tx
      .select({ status: appointments.status })
      .from(appointments)
      .where(
        and(
          eq(appointments.id, input.appointmentId),
          eq(appointments.teamId, input.teamId),
        ),
      )
      .for("update")
      .limit(1);

    const cancelled = await tx
      .update(appointments)
      .set({
        status: "cancelled",
        cancelledAt,
        cancellationReason: input.reason ?? "Cancelled by the customer in chat",
      })
      .where(
        and(
          eq(appointments.id, input.appointmentId),
          eq(appointments.teamId, input.teamId),
          sql`${appointments.status} in ('hold', 'confirmed')`,
          // A row mirrored from a connected calendar is not a booking anyone
          // here made; the id may come from an API caller, not only /lookup.
          eq(appointments.origin, "replycleverly"),
        ),
      )
      .returning({ id: appointments.id, calendarId: appointments.calendarId });

    if (cancelled[0] && before?.status === "confirmed") {
      await recordAppointmentEvent(tx, {
        teamId: input.teamId,
        appointmentId: cancelled[0].id,
        calendarId: cancelled[0].calendarId,
        eventType: "cancelled",
        actor: input.actor ?? AI_ACTOR,
        occurredAt: cancelledAt,
      });
    }
    return cancelled;
  });

  if (result.length === 0) {
    return { ok: false, reason: NOT_FOUND_REASON, code: "not_found" };
  }
  return { ok: true };
}

/**
 * Move a booking to a time that was offered. Same checks as a new hold —
 * gate, eligibility, policy, the live calendar — then the old row is
 * cancelled and the new one written in one transaction, so the customer is
 * never left with neither. The patient details travel with it.
 */
export async function rescheduleCustomerAppointment(input: {
  teamId: string;
  appointmentId: string;
  startsAt: string;
  conversationId?: string | null;
  /** Recorded on the old row; defaults to the chat wording. */
  reason?: string;
  /** Who is moving it, for the reports: the AI in chat (default) or an API key. */
  actor?: BookingActor;
  now?: Date;
}): Promise<
  | { ok: true; appointmentId: string; startsAt: string; endsAt: string; timezone: string; resourceName: string }
  | { ok: false; reason: string; code: string }
> {
  const gate = await checkBookingGate(input.teamId);
  if (!gate.allowed) {
    return { ok: false, reason: gate.reason, code: gate.code };
  }

  const startsAt = new Date(input.startsAt);
  if (Number.isNaN(startsAt.getTime())) {
    return { ok: false, reason: NO_TIMES, code: "outside_availability" };
  }

  const db = getDb();
  const [existing] = await db
    .select()
    .from(appointments)
    .where(
      and(
        eq(appointments.id, input.appointmentId),
        eq(appointments.teamId, input.teamId),
        sql`${appointments.status} in ('hold', 'confirmed')`,
        // A row mirrored from a connected calendar is not a booking anyone
        // here made; the id may come from an API caller, not only /lookup.
        eq(appointments.origin, "replycleverly"),
      ),
    )
    .limit(1);
  if (!existing) {
    return { ok: false, reason: NOT_FOUND_REASON, code: "not_found" };
  }

  const resources = await getBookableResources(input.teamId);
  const resource = resources.find((item) => item.calendar?.id === existing.calendarId);
  const eligibility = checkResourceEligibility(
    resource ? { isActive: resource.isActive, isDeleted: resource.isDeleted } : null,
    resource?.calendar ? { isActive: resource.calendar.isActive } : null,
  );
  if (!eligibility.allowed) {
    return { ok: false, reason: eligibility.reason, code: eligibility.code };
  }

  const calendar = resource!.calendar!;
  const now = input.now ?? new Date();

  const policy = checkSlotPolicy(startsAt, calendar, now);
  if (!policy.allowed) {
    return { ok: false, reason: policy.reason, code: policy.code };
  }
  if (!(await isOfferableSlot(calendar, resource!.id, startsAt, now))) {
    return { ok: false, reason: OUTSIDE_AVAILABILITY_REASON, code: "outside_availability" };
  }

  const endsAt = slotEndFor(startsAt, calendar.slotMinutes);

  try {
    const [created] = await db.transaction(async (tx) => {
      await tx
        .update(appointments)
        .set({ status: "cancelled", cancelledAt: now, cancellationReason: input.reason ?? "Rescheduled by the customer in chat" })
        .where(eq(appointments.id, existing.id));

      const inserted = await tx
        .insert(appointments)
        .values({
          teamId: input.teamId,
          calendarId: calendar.id,
          contactId: existing.contactId,
          conversationId: input.conversationId ?? existing.conversationId,
          bookedBy: "ai",
          origin: "replycleverly",
          slot: toSlotRange(startsAt, endsAt),
          status: "confirmed",
          holdExpiresAt: null,
          patientName: existing.patientName,
          patientEmail: existing.patientEmail,
          patientPhone: existing.patientPhone,
          notes: existing.notes,
          idempotencyKey: buildIdempotencyKey({
            conversationId: input.conversationId ?? existing.conversationId,
            calendarId: calendar.id,
            startsAt,
          }),
        })
        .returning({ id: appointments.id });

      if (inserted[0]) {
        // Moving a hold confirms it, so that is the booking itself.
        await recordAppointmentEvent(tx, {
          teamId: input.teamId,
          appointmentId: inserted[0].id,
          calendarId: calendar.id,
          eventType: existing.status === "confirmed" ? "rescheduled" : "booked",
          actor: input.actor ?? AI_ACTOR,
          previousAppointmentId: existing.id,
          occurredAt: now,
        });
      }
      return inserted;
    });

    if (!created) {
      return { ok: false, reason: UNAVAILABLE, code: "unavailable" };
    }
    return {
      ok: true,
      appointmentId: created.id,
      startsAt: startsAt.toISOString(),
      endsAt: endsAt.toISOString(),
      timezone: calendar.timezone,
      resourceName: resource!.displayName,
    };
  } catch (error) {
    if (isOverlapViolation(error) || isDuplicateBooking(error)) {
      return { ok: false, reason: SLOT_TAKEN_REASON, code: "slot_taken" };
    }
    console.error("[booking] reschedule failed", error);
    return { ok: false, reason: UNAVAILABLE, code: "unavailable" };
  }
}

/**
 * Book in one call, for an external system through the public API: the same
 * hold every chat booking starts as — so gate, eligibility, notice/horizon
 * policy and the live calendar all run, and the exclusion constraint settles
 * a race — promoted straight to confirmed with the details supplied. If the
 * promotion fails the hold is handed back rather than left to lapse.
 */
export async function bookAppointment(input: {
  teamId: string;
  resourceId: string;
  startsAt: string;
  patientName: string;
  patientEmail?: string | null;
  patientPhone?: string | null;
  notes?: string | null;
  /** The API key making the booking, so the reports can name the integration. */
  apiKeyId?: string | null;
}): Promise<
  | { ok: true; appointmentId: string; startsAt: string; endsAt: string; timezone: string; resourceName: string }
  | { ok: false; reason: string; code: string }
> {
  const held = await holdSlot({
    teamId: input.teamId,
    resourceId: input.resourceId,
    startsAt: input.startsAt,
    bookedBy: "customer",
  });
  if (!held.ok) return held;

  const confirmed = await confirmBooking({
    teamId: input.teamId,
    appointmentId: held.appointmentId,
    patientName: input.patientName,
    patientEmail: input.patientEmail,
    patientPhone: input.patientPhone,
    notes: input.notes,
    actor: { type: "api", apiKeyId: input.apiKeyId },
  });
  if (!confirmed.ok) {
    await releaseHold(input.teamId, held.appointmentId);
    return confirmed;
  }

  return {
    ok: true,
    appointmentId: held.appointmentId,
    startsAt: held.startsAt,
    endsAt: held.endsAt,
    timezone: held.timezone,
    resourceName: held.resourceName,
  };
}
