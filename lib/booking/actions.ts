"use server";

import { revalidatePath } from "next/cache";
import { after } from "next/server";
import { and, eq, lt } from "drizzle-orm";

import { getDb, isDbConfigured } from "@/lib/db";
import { teams } from "@/lib/db/schema";
import {
  appointmentAvailabilityRules,
  appointmentCalendars,
  appointmentExceptions,
  appointmentResources,
  appointments,
} from "@/lib/db/booking-schema";
import { loadBusinessAccessContext } from "@/lib/business/queries";
import { validateRequestedTeamId } from "@/lib/team/validation";

import {
  checkBookingGate,
  checkResourceEligibility,
  checkSlotPolicy,
  getBookingPlanAccess,
  OUTSIDE_AVAILABILITY_REASON,
  SLOT_TAKEN_REASON,
} from "./eligibility";
import { computeAvailableSlots, isOfferableSlot } from "./availability";
import { recordAppointmentEvent } from "./events";
import { notifyBookingEvent } from "./notify";
import { canManageBooking } from "./permissions";
import {
  buildIdempotencyKey,
  isDuplicateBooking,
  isOverlapViolation,
  slotEndFor,
  toSlotRange,
} from "./slot";
import {
  isValidTimeZone,
  parseWallClock,
  todayInZone,
  zonedTimeToUtc,
} from "./timezone";
import {
  getAppointmentById,
  getAppointmentsSettingsData,
  getBookableResources,
  getBookingPageData,
} from "./queries";
import type {
  AppointmentDetailsInput,
  AvailabilityRuleInput,
  ExceptionInput,
  AvailableSlot,
  BookingMutationResult,
  BookingViewKey,
  CalendarInput,
  ManualBookingInput,
  ResourceInput,
} from "./types";

const BOOKING_PATH = "/dashboard/booking";
const SETTINGS_PATH = "/dashboard/settings/appointments";

/* ── Read passthroughs (client components call these) ───────────────────── */

export async function fetchBookingPageData(
  teamId: string,
  view: BookingViewKey,
  page = 1,
) {
  return getBookingPageData(teamId, view, page);
}

export async function fetchAppointmentsSettingsData(teamId: string) {
  return getAppointmentsSettingsData(teamId);
}

/* ── Shared scope + permission resolution ──────────────────────────────── */

/** `userId` is the acting teammate's user_profile.id, for the Booking reports. */
type ManageContext = { teamId: string; userId: string };

/**
 * Every mutation below re-derives scope and permission from the session — never
 * from anything the caller sent beyond the team id, which is itself validated.
 * A server action is a public HTTP endpoint: the disabled buttons in the UI are
 * an affordance that explains the rule, and this is the rule.
 */
async function resolveManageContext(
  teamId: string,
): Promise<ManageContext | BookingMutationResult> {
  if (!isDbConfigured()) {
    return { error: "Database is not configured." };
  }

  const teamScope = await validateRequestedTeamId(teamId);
  if (!teamScope.ok) {
    return { error: teamScope.error };
  }

  const access = await loadBusinessAccessContext({
    profileUserId: teamScope.profileUserId,
    profileOrgId: teamScope.orgId,
    isOrgLevel: teamScope.isOrgLevel,
    isTeamLevel: !teamScope.isOrgLevel,
  });

  if (!canManageBooking(access)) {
    return { error: "You do not have permission to manage booking." };
  }

  return { teamId: teamScope.teamId, userId: teamScope.profileUserId };
}

function isManageError(
  value: ManageContext | BookingMutationResult,
): value is BookingMutationResult {
  return "error" in value;
}

/**
 * Plan gate for booking SETUP and for anything that brings booking back online
 * (add/edit a resource, hours, blocks, activating a person, turning booking
 * on). Viewing, cancelling, deleting, deactivating and switching booking off
 * stay open so a downgraded business can still wind down what it has.
 */
async function requireBookingPlan(
  teamId: string,
): Promise<BookingMutationResult | null> {
  const plan = await getBookingPlanAccess(teamId);
  return plan.included
    ? null
    : {
        error: `Booking is available on the ${plan.minPlanLabel} plan. Upgrade to set it up.`,
      };
}

function revalidateBooking() {
  revalidatePath(BOOKING_PATH);
  revalidatePath(SETTINGS_PATH);
}

/* ── Resources ─────────────────────────────────────────────────────────── */

function normalizeResourceInput(
  input: ResourceInput,
): { displayName: string; specialty: string | null; description: string | null } | { error: string } {
  const displayName = input.displayName?.trim();
  if (!displayName) {
    return { error: "A name is required." };
  }
  if (displayName.length > 120) {
    return { error: "Name must be 120 characters or fewer." };
  }

  const specialty = input.specialty?.trim() || null;
  if (specialty && specialty.length > 80) {
    return { error: "Specialty must be 80 characters or fewer." };
  }

  const description = input.description?.trim() || null;
  if (description && description.length > 500) {
    return { error: "Description must be 500 characters or fewer." };
  }

  return { displayName, specialty, description };
}

export async function createResource(
  teamId: string,
  input: ResourceInput,
): Promise<BookingMutationResult> {
  const ctx = await resolveManageContext(teamId);
  if (isManageError(ctx)) return ctx;
  const planLocked = await requireBookingPlan(ctx.teamId);
  if (planLocked) return planLocked;

  const normalized = normalizeResourceInput(input);
  if ("error" in normalized) return normalized;

  const db = getDb();
  await db.insert(appointmentResources).values({
    teamId: ctx.teamId,
    displayName: normalized.displayName,
    specialty: normalized.specialty,
    description: normalized.description,
    isActive: input.isActive ?? true,
  });

  revalidateBooking();
  return { success: `${normalized.displayName} added.` };
}

export async function updateResource(
  teamId: string,
  resourceId: string,
  input: ResourceInput,
): Promise<BookingMutationResult> {
  const ctx = await resolveManageContext(teamId);
  if (isManageError(ctx)) return ctx;
  const planLocked = await requireBookingPlan(ctx.teamId);
  if (planLocked) return planLocked;

  const normalized = normalizeResourceInput(input);
  if ("error" in normalized) return normalized;

  const db = getDb();
  const result = await db
    .update(appointmentResources)
    .set({
      displayName: normalized.displayName,
      specialty: normalized.specialty,
      description: normalized.description,
      ...(input.isActive === undefined ? {} : { isActive: input.isActive }),
    })
    .where(
      and(
        eq(appointmentResources.id, resourceId),
        eq(appointmentResources.teamId, ctx.teamId),
      ),
    )
    .returning({ id: appointmentResources.id });

  if (result.length === 0) {
    return { error: "That person could not be found for this business." };
  }

  revalidateBooking();
  return { success: "Saved." };
}

/**
 * Remove a bookable person — a SOFT delete.
 *
 * This used to be a hard DELETE, and every child FK is ON DELETE CASCADE:
 * appointment_resources -> appointment_calendars -> {availability rules,
 * exceptions, appointments}. One click destroyed the person, their schedule,
 * their hours AND every appointment ever made with them, completed history
 * included, with no way back short of a database restore.
 *
 * Now it sets `is_deleted` and stamps `deleted_at`. Every read goes through
 * getBookableResources, which filters `is_deleted = false`, so the person
 * disappears from the product while the rows — and the clinic's record of who
 * was seen and when — stay intact.
 *
 * The guard on upcoming appointments is KEPT even though nothing is destroyed
 * any more, because removal still hides live bookings from the screens the team
 * works from. A patient holding a confirmed time must not silently vanish from
 * Today. Deactivating is the answer there and the message says so.
 */
export async function deleteResource(
  teamId: string,
  resourceId: string,
): Promise<BookingMutationResult> {
  const ctx = await resolveManageContext(teamId);
  if (isManageError(ctx)) return ctx;

  const resources = await getBookableResources(ctx.teamId);
  const target = resources.find((resource) => resource.id === resourceId);

  if (!target) {
    return { error: "That person could not be found for this business." };
  }

  if (target.upcomingAppointments > 0) {
    const count = target.upcomingAppointments;
    return {
      error:
        `${target.displayName} still has ${count} upcoming appointment${count === 1 ? "" : "s"}. ` +
        "Cancel those first, or switch this person off to stop new bookings while keeping the ones already made.",
    };
  }

  const db = getDb();
  const result = await db
    .update(appointmentResources)
    .set({ isDeleted: true, deletedAt: new Date() })
    .where(
      and(
        eq(appointmentResources.id, resourceId),
        eq(appointmentResources.teamId, ctx.teamId),
        // Re-assert in the predicate: two tabs racing the same removal should
        // not produce a second write that moves deleted_at.
        eq(appointmentResources.isDeleted, false),
      ),
    )
    .returning({ id: appointmentResources.id });

  if (result.length === 0) {
    return { error: "That person could not be found for this business." };
  }

  revalidateBooking();
  return { success: `${target.displayName} removed.` };
}

/**
 * The temporary switch: take this person off the booking rota without removing
 * them. Existing appointments stay honoured and visible; only new bookings stop.
 *
 * Separate from `updateResource` so the roster toggle is one round trip and
 * cannot accidentally carry a half-filled edit form with it.
 */
export async function setResourceActive(
  teamId: string,
  resourceId: string,
  isActive: boolean,
): Promise<BookingMutationResult> {
  const ctx = await resolveManageContext(teamId);
  if (isManageError(ctx)) return ctx;
  if (isActive) {
    const planLocked = await requireBookingPlan(ctx.teamId);
    if (planLocked) return planLocked;
  }

  const db = getDb();
  const result = await db
    .update(appointmentResources)
    .set({ isActive })
    .where(
      and(
        eq(appointmentResources.id, resourceId),
        eq(appointmentResources.teamId, ctx.teamId),
        // A removed person is not re-activatable from the roster — they are not
        // on it. Restoring one is a deliberate act, not a toggle.
        eq(appointmentResources.isDeleted, false),
      ),
    )
    .returning({ displayName: appointmentResources.displayName });

  const row = result[0];
  if (!row) {
    return { error: "That person could not be found for this business." };
  }

  revalidateBooking();
  return {
    success: isActive
      ? `${row.displayName} is taking bookings.`
      : `${row.displayName} is not taking new bookings. Existing appointments are unchanged.`,
  };
}

/* ── Calendars + working hours ─────────────────────────────────────────── */

/**
 * Save a person's schedule and their working hours in ONE call.
 *
 * These were two actions, and splitting them created a dead end on the primary
 * setup path: a brand-new person has no calendar, the rules need a calendar id
 * to hang off, so the hours editor disabled itself on exactly the pass where
 * somebody was trying to fill it in. They saved, got a calendar with zero
 * hours, and were then refused by the booking toggle for having no working
 * hours — having just been prevented from entering any.
 *
 * One transaction: upsert the calendar, take its id, replace the rules. The
 * rules are replaced wholesale rather than patched because the UI edits a week
 * as a single form; a partial save would leave someone bookable on a day the
 * operator believed they had just removed.
 */
export async function saveSchedule(
  teamId: string,
  resourceId: string,
  calendar: CalendarInput,
  rules: AvailabilityRuleInput[],
): Promise<BookingMutationResult> {
  const ctx = await resolveManageContext(teamId);
  if (isManageError(ctx)) return ctx;
  const planLocked = await requireBookingPlan(ctx.teamId);
  if (planLocked) return planLocked;

  if (!isValidTimeZone(calendar.timezone)) {
    return { error: "That time zone isn't recognised." };
  }
  if (calendar.slotMinutes < 5 || calendar.slotMinutes > 480) {
    return { error: "Appointment length must be between 5 and 480 minutes." };
  }
  if (calendar.minLeadMinutes < 0 || calendar.minLeadMinutes > 20160) {
    return { error: "Minimum notice must be between 0 minutes and 14 days." };
  }
  if (calendar.maxAdvanceDays < 1 || calendar.maxAdvanceDays > 730) {
    return { error: "Booking horizon must be between 1 and 730 days." };
  }

  for (const rule of rules) {
    if (rule.weekday < 0 || rule.weekday > 6) {
      return { error: "Invalid day of week." };
    }
    const start = parseWallClock(rule.startTime);
    const end = parseWallClock(rule.endTime);
    if (start === null || end === null) {
      return { error: "Times must be in HH:MM form." };
    }
    if (end <= start) {
      return { error: "Each window must end after it starts." };
    }
  }

  const db = getDb();

  const [resource] = await db
    .select({ id: appointmentResources.id })
    .from(appointmentResources)
    .where(
      and(
        eq(appointmentResources.id, resourceId),
        eq(appointmentResources.teamId, ctx.teamId),
      ),
    )
    .limit(1);

  if (!resource) {
    return { error: "That person could not be found for this business." };
  }

  await db.transaction(async (tx) => {
    // One calendar per resource, so the unique constraint makes this an upsert
    // rather than a create: saving twice cannot produce a second schedule.
    const [saved] = await tx
      .insert(appointmentCalendars)
      .values({
        teamId: ctx.teamId,
        resourceId,
        timezone: calendar.timezone,
        slotMinutes: calendar.slotMinutes,
        minLeadMinutes: calendar.minLeadMinutes,
        maxAdvanceDays: calendar.maxAdvanceDays,
        isActive: calendar.isActive ?? true,
      })
      .onConflictDoUpdate({
        target: appointmentCalendars.resourceId,
        set: {
          timezone: calendar.timezone,
          slotMinutes: calendar.slotMinutes,
          minLeadMinutes: calendar.minLeadMinutes,
          maxAdvanceDays: calendar.maxAdvanceDays,
          ...(calendar.isActive === undefined
            ? {}
            : { isActive: calendar.isActive }),
        },
      })
      .returning({ id: appointmentCalendars.id });

    if (!saved) {
      throw new Error("calendar upsert returned no row");
    }

    await tx
      .delete(appointmentAvailabilityRules)
      .where(eq(appointmentAvailabilityRules.calendarId, saved.id));

    if (rules.length > 0) {
      await tx.insert(appointmentAvailabilityRules).values(
        rules.map((rule) => ({
          teamId: ctx.teamId,
          calendarId: saved.id,
          weekday: rule.weekday,
          startTime: rule.startTime,
          endTime: rule.endTime,
          isActive: true,
        })),
      );
    }
  });

  revalidateBooking();
  return {
    success:
      rules.length > 0
        ? "Schedule and working hours saved."
        : "Schedule saved. Add working hours to make this person bookable.",
  };
}

/* ── Blocked time (leave, holidays, one-off closures) ──────────────────── */

/** A block longer than this is almost certainly a typo in the year field. */
const MAX_BLOCK_DAYS = 366;

/**
 * Block a span of dates for one person — leave, a public holiday, a closed
 * afternoon. Subtracted from their weekly hours when free slots are worked out.
 *
 * Dates in, instants out. The operator picks "3 Oct" to "7 Oct" meaning whole
 * days in the CLINIC's zone, so the range is built as [start 00:00 local,
 * end+1 day 00:00 local) — half-open, and inclusive of the end date the way a
 * human means it. Doing this in the browser's zone instead would block the
 * wrong hours for any operator not sitting in the clinic.
 *
 * This does NOT cancel bookings already inside the range. Nothing here should
 * silently break a promise made to a patient; the editor shows the count and
 * the team decides. That is also why an existing block is not merged or
 * adjusted — each one is a separate decision with its own reason.
 */
export async function addException(
  teamId: string,
  calendarId: string,
  input: ExceptionInput,
): Promise<BookingMutationResult> {
  const ctx = await resolveManageContext(teamId);
  if (isManageError(ctx)) return ctx;
  const planLocked = await requireBookingPlan(ctx.teamId);
  if (planLocked) return planLocked;

  const db = getDb();
  const [calendar] = await db
    .select({
      id: appointmentCalendars.id,
      timezone: appointmentCalendars.timezone,
    })
    .from(appointmentCalendars)
    .where(
      and(
        eq(appointmentCalendars.id, calendarId),
        eq(appointmentCalendars.teamId, ctx.teamId),
      ),
    )
    .limit(1);

  if (!calendar) {
    return { error: "That schedule could not be found for this business." };
  }

  const start = parseDateOnly(input.startDate);
  const end = parseDateOnly(input.endDate);
  if (!start || !end) {
    return { error: "Pick a start and end date." };
  }

  // Both bounds are compared as "YYYY-MM-DD" strings, which sort
  // lexicographically, against TODAY IN THE CLINIC'S ZONE. Using the server's
  // own today would reject a legitimate block for a clinic hours ahead of UTC.
  const today = todayInZone(calendar.timezone);
  const startDate = input.startDate.trim();
  const endDate = input.endDate.trim();

  if (startDate < today) {
    return {
      error: "The start date can't be in the past. Pick today or later.",
    };
  }

  // <= not <: the end date is INCLUSIVE, so the same date twice means "block
  // this one day" — a single day off is the commonest block there is.
  if (endDate < startDate) {
    return { error: "The end date must be on or after the start date." };
  }

  const startsAt = zonedTimeToUtc(
    start.year,
    start.month,
    start.day,
    0,
    0,
    calendar.timezone,
  );
  // end + 1 day, so the end date the operator picked is itself blocked.
  const endsAt = zonedTimeToUtc(
    end.year,
    end.month,
    end.day + 1,
    0,
    0,
    calendar.timezone,
  );

  const days = Math.round(
    (endsAt.getTime() - startsAt.getTime()) / (24 * 60 * 60_000),
  );
  if (days > MAX_BLOCK_DAYS) {
    return { error: "That block covers more than a year. Check the dates." };
  }

  const reason = input.reason?.trim() || null;
  if (reason && reason.length > 120) {
    return { error: "Reason must be 120 characters or fewer." };
  }

  await db.insert(appointmentExceptions).values({
    teamId: ctx.teamId,
    calendarId,
    period: toSlotRange(startsAt, endsAt),
    reason,
  });

  revalidateBooking();
  return { success: "Time blocked." };
}

/** Remove a block, putting those dates back on the rota. */
export async function deleteException(
  teamId: string,
  exceptionId: string,
): Promise<BookingMutationResult> {
  const ctx = await resolveManageContext(teamId);
  if (isManageError(ctx)) return ctx;

  const db = getDb();
  const result = await db
    .delete(appointmentExceptions)
    .where(
      and(
        eq(appointmentExceptions.id, exceptionId),
        eq(appointmentExceptions.teamId, ctx.teamId),
      ),
    )
    .returning({ id: appointmentExceptions.id });

  if (result.length === 0) {
    return { error: "That block could not be found for this business." };
  }

  revalidateBooking();
  return { success: "Block removed." };
}

/** "2026-10-03" -> parts. Null for anything that is not a plain ISO date. */
function parseDateOnly(
  value: string,
): { year: number; month: number; day: number } | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value?.trim() ?? "");
  if (!match) return null;

  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;

  return { year, month, day };
}

/* ── The business switch ───────────────────────────────────────────────── */

export async function setBookingEnabled(
  teamId: string,
  enabled: boolean,
): Promise<BookingMutationResult> {
  const ctx = await resolveManageContext(teamId);
  if (isManageError(ctx)) return ctx;

  if (enabled) {
    // Plan gate: turning booking ON needs the entitlement. Turning it OFF is
    // always allowed, so a downgraded business can still close its books.
    const plan = await getBookingPlanAccess(ctx.teamId);
    if (!plan.included) {
      return {
        error: `Booking is available on the ${plan.minPlanLabel} plan. Upgrade to turn it on.`,
      };
    }

    // Turning booking ON with nothing bookable would put the switch in a state
    // the product cannot honour — the AI would offer a service that has no
    // slots behind it.
    const resources = await getBookableResources(ctx.teamId);
    const ready = resources.some(
      (resource) =>
        resource.isActive &&
        resource.calendar?.isActive &&
        resource.calendar.rules.some((rule) => rule.isActive),
    );

    if (!ready) {
      // Name the step that is actually missing. A single catch-all message
      // ("add a person with a schedule and working hours") reads as "you have
      // done nothing" to somebody who has done two of the three, and leaves
      // them re-checking the parts that were already fine.
      const activeResources = resources.filter((resource) => resource.isActive);

      if (activeResources.length === 0) {
        return {
          error:
            resources.length === 0
              ? "Add someone who can be booked first, in Settings → Appointments."
              : "Everyone is marked inactive. Activate at least one person before turning booking on.",
        };
      }

      const withCalendar = activeResources.filter(
        (resource) => resource.calendar?.isActive,
      );
      if (withCalendar.length === 0) {
        return {
          error:
            "Give at least one person a schedule (Settings → Appointments → Hours) before turning booking on.",
        };
      }

      return {
        error:
          "No working hours are set yet, so there would be nothing to book. Add at least one weekly window under Hours.",
      };
    }
  }

  const db = getDb();
  await db
    .update(teams)
    .set({ isBookingEnabled: enabled })
    .where(eq(teams.id, ctx.teamId));

  revalidateBooking();
  return { success: enabled ? "Booking is on." : "Booking is off." };
}

/* ── Availability + booking ────────────────────────────────────────────── */

/** Offer the next free slots for one resource. Read-only. */
export async function fetchAvailableSlots(
  teamId: string,
  resourceId: string,
  days = 14,
): Promise<{ slots: AvailableSlot[] } | { error: string }> {
  const ctx = await resolveManageContext(teamId);
  if (isManageError(ctx)) return { error: ctx.error ?? "Unavailable." };

  const resources = await getBookableResources(ctx.teamId);
  const resource = resources.find((item) => item.id === resourceId);

  const eligibility = checkResourceEligibility(
    resource
      ? { isActive: resource.isActive, isDeleted: resource.isDeleted }
      : null,
    resource?.calendar ? { isActive: resource.calendar.isActive } : null,
  );
  if (!eligibility.allowed) {
    return { error: eligibility.reason };
  }

  const calendar = resource!.calendar!;
  const now = new Date();
  const from = now;
  const to = new Date(now.getTime() + days * 24 * 60 * 60_000);

  const slots = await computeAvailableSlots(
    calendar,
    resource!.id,
    { from, to },
    now,
  );

  return { slots };
}

/**
 * Create a booking.
 *
 * The order here is the whole design:
 *
 *   1. scope + permission          — may this user act on this business
 *   2. checkBookingGate            — may this business book at all (fail-closed)
 *   3. checkResourceEligibility    — is this doctor bookable
 *   4. checkSlotPolicy             — notice / horizon, re-run at write time
 *   5. isOfferableSlot             — does this instant land on the real grid
 *   6. INSERT                      — the exclusion constraint has the last word
 *
 * Steps 4 and 5 were already run when the slot was offered. They are run again
 * here because minutes pass in between: a two-hour minimum notice can expire
 * while somebody is typing, and another visitor can take the slot. Step 6 is
 * what actually makes double-booking impossible — a check-then-insert in
 * application code loses that race, so the constraint is the authority and
 * everything above it exists to produce a decent message instead of a raw
 * 23P01.
 */
export async function createManualBooking(
  teamId: string,
  input: ManualBookingInput,
): Promise<BookingMutationResult> {
  const ctx = await resolveManageContext(teamId);
  if (isManageError(ctx)) return ctx;

  const gate = await checkBookingGate(ctx.teamId);
  if (!gate.allowed) {
    return { error: gate.reason };
  }

  const patientName = input.patientName?.trim();
  if (!patientName) {
    return { error: "A name is required to book." };
  }

  const startsAt = new Date(input.startsAt);
  if (Number.isNaN(startsAt.getTime())) {
    return { error: "That time could not be read." };
  }

  const resources = await getBookableResources(ctx.teamId);
  const resource = resources.find((item) => item.id === input.resourceId);

  const eligibility = checkResourceEligibility(
    resource
      ? { isActive: resource.isActive, isDeleted: resource.isDeleted }
      : null,
    resource?.calendar ? { isActive: resource.calendar.isActive } : null,
  );
  if (!eligibility.allowed) {
    return { error: eligibility.reason };
  }

  const calendar = resource!.calendar!;
  const now = new Date();

  const policy = checkSlotPolicy(startsAt, calendar, now);
  if (!policy.allowed) {
    return { error: policy.reason };
  }

  const offerable = await isOfferableSlot(
    calendar,
    resource!.id,
    startsAt,
    now,
  );
  if (!offerable) {
    return { error: OUTSIDE_AVAILABILITY_REASON };
  }

  const endsAt = slotEndFor(startsAt, calendar.slotMinutes);
  const db = getDb();

  try {
    const [created] = await db.transaction(async (tx) => {
      // Free abandoned AI holds on this calendar first. A receptionist booking
      // over the phone must not be told "that time has just been taken" by a
      // chat somebody closed ten minutes ago — the slot is genuinely free, the
      // row just has not caught up. The exclusion constraint cannot tell the
      // difference itself (an index predicate must be IMMUTABLE, so it cannot
      // call now()), so the staleness is written away here, in the same
      // transaction as the booking.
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

      const inserted = await tx
        .insert(appointments)
        .values({
        teamId: ctx.teamId,
        calendarId: calendar.id,
        bookedBy: "agent",
        origin: "replycleverly",
        slot: toSlotRange(startsAt, endsAt),
        // A manual booking is made with the patient present or on the phone, so
        // it is confirmed immediately — the hold state exists for the gap while
        // a chat customer decides, and there is no such gap here.
        status: "confirmed",
        holdExpiresAt: null,
        patientName,
        patientEmail: input.patientEmail?.trim() || null,
        patientPhone: input.patientPhone?.trim() || null,
        notes: input.notes?.trim() || null,
        idempotencyKey: buildIdempotencyKey({
          calendarId: calendar.id,
          startsAt,
        }),
      })
        .returning({ id: appointments.id });

      if (inserted[0]) {
        await recordAppointmentEvent(tx, {
          teamId: ctx.teamId,
          appointmentId: inserted[0].id,
          calendarId: calendar.id,
          eventType: "booked",
          actor: { type: "agent", userId: ctx.userId },
        });
      }
      return inserted;
    });

    revalidateBooking();

    if (created) {
      // The customer gets the same confirmation email as a chat booking. No
      // dashboard alert: the teammate who booked it already knows.
      after(() =>
        notifyBookingEvent({
          teamId: ctx.teamId,
          appointmentId: created.id,
          event: "confirmed",
          alert: false,
        }),
      );
    }

    const appointment = created
      ? await getAppointmentById(ctx.teamId, created.id)
      : null;

    return {
      success: "Appointment booked.",
      appointment: appointment ?? undefined,
    };
  } catch (error) {
    if (isOverlapViolation(error) || isDuplicateBooking(error)) {
      return { error: SLOT_TAKEN_REASON };
    }
    console.error("[booking] failed to create appointment", error);
    return {
      error: "We couldn't save that appointment. Please try again.",
    };
  }
}

/** Cancel. Stays available while the booking gate is shut, deliberately. */
export async function cancelAppointment(
  teamId: string,
  appointmentId: string,
  reason?: string,
): Promise<BookingMutationResult> {
  const ctx = await resolveManageContext(teamId);
  if (isManageError(ctx)) return ctx;

  const db = getDb();
  const [existing] = await db
    .select({
      status: appointments.status,
      origin: appointments.origin,
      calendarId: appointments.calendarId,
    })
    .from(appointments)
    .where(
      and(
        eq(appointments.id, appointmentId),
        eq(appointments.teamId, ctx.teamId),
      ),
    )
    .limit(1);

  if (!existing) {
    return { error: "That appointment could not be found." };
  }

  const cancelledAt = new Date();
  await db.transaction(async (tx) => {
    await tx
      .update(appointments)
      .set({
        status: "cancelled",
        cancelledAt,
        cancellationReason: reason?.trim() || null,
      })
      .where(
        and(
          eq(appointments.id, appointmentId),
          eq(appointments.teamId, ctx.teamId),
        ),
      );

    // Only a confirmed booking of ours counts as a cancellation in the
    // reports: a hold was never a booking, and a closed row is not re-cancelled.
    if (existing.origin !== "provider_sync" && existing.status === "confirmed") {
      await recordAppointmentEvent(tx, {
        teamId: ctx.teamId,
        appointmentId,
        calendarId: existing.calendarId,
        eventType: "cancelled",
        actor: { type: "agent", userId: ctx.userId },
        occurredAt: cancelledAt,
      });
    }
  });

  revalidateBooking();

  // Email the customer only when a live booking of ours was actually called
  // off — not a calendar-sync entry, and not one that was already closed.
  if (
    existing.origin !== "provider_sync" &&
    (existing.status === "hold" || existing.status === "confirmed")
  ) {
    after(() =>
      notifyBookingEvent({
        teamId: ctx.teamId,
        appointmentId,
        event: "cancelled",
        alert: false,
      }),
    );
  }

  return { success: "Appointment cancelled." };
}

/**
 * Mark how an appointment actually went. Only these two outcomes, and only from
 * a live state — reopening a cancelled booking would put its slot back into
 * contention behind the operator's back.
 */
export async function markAppointmentOutcome(
  teamId: string,
  appointmentId: string,
  outcome: "completed" | "no_show",
): Promise<BookingMutationResult> {
  const ctx = await resolveManageContext(teamId);
  if (isManageError(ctx)) return ctx;

  const db = getDb();
  const [existing] = await db
    .select({ status: appointments.status })
    .from(appointments)
    .where(
      and(
        eq(appointments.id, appointmentId),
        eq(appointments.teamId, ctx.teamId),
      ),
    )
    .limit(1);

  if (!existing) {
    return { error: "That appointment could not be found." };
  }
  if (existing.status !== "hold" && existing.status !== "confirmed") {
    return { error: "That appointment has already been closed." };
  }

  await db
    .update(appointments)
    .set({ status: outcome })
    .where(
      and(
        eq(appointments.id, appointmentId),
        eq(appointments.teamId, ctx.teamId),
      ),
    );

  revalidateBooking();
  return {
    success: outcome === "completed" ? "Marked as attended." : "Marked as a no-show.",
  };
}

/**
 * Move a booking to a different slot.
 *
 * Implemented as cancel + rebook inside one transaction rather than an UPDATE
 * of `slot`: the exclusion constraint would otherwise see the row conflicting
 * with itself on an overlapping move (13:00–13:30 → 13:15–13:45), and the
 * operator would be told the slot is taken by the very appointment they are
 * moving.
 */
export async function rescheduleAppointment(
  teamId: string,
  appointmentId: string,
  newStartsAt: string,
): Promise<BookingMutationResult> {
  const ctx = await resolveManageContext(teamId);
  if (isManageError(ctx)) return ctx;

  const gate = await checkBookingGate(ctx.teamId);
  if (!gate.allowed) {
    return { error: gate.reason };
  }

  const startsAt = new Date(newStartsAt);
  if (Number.isNaN(startsAt.getTime())) {
    return { error: "That time could not be read." };
  }

  const existing = await getAppointmentById(ctx.teamId, appointmentId);
  if (!existing) {
    return { error: "That appointment could not be found." };
  }
  if (existing.origin === "provider_sync") {
    return {
      error:
        "This entry comes from a connected calendar. Change it there and it will update here.",
    };
  }
  if (existing.status !== "hold" && existing.status !== "confirmed") {
    return { error: "That appointment has already been closed." };
  }

  const resources = await getBookableResources(ctx.teamId);
  const resource = resources.find((item) => item.id === existing.resourceId);

  const eligibility = checkResourceEligibility(
    resource
      ? { isActive: resource.isActive, isDeleted: resource.isDeleted }
      : null,
    resource?.calendar ? { isActive: resource.calendar.isActive } : null,
  );
  if (!eligibility.allowed) {
    return { error: eligibility.reason };
  }

  const calendar = resource!.calendar!;
  const now = new Date();

  const policy = checkSlotPolicy(startsAt, calendar, now);
  if (!policy.allowed) {
    return { error: policy.reason };
  }

  // The same rule as a new booking: only an instant on the real open grid.
  const offerable = await isOfferableSlot(
    calendar,
    resource!.id,
    startsAt,
    now,
  );
  if (!offerable) {
    return { error: OUTSIDE_AVAILABILITY_REASON };
  }

  const endsAt = slotEndFor(startsAt, calendar.slotMinutes);
  const db = getDb();

  let movedToId: string | undefined;
  try {
    movedToId = await db.transaction(async (tx) => {
      // Free the old slot first, inside the transaction, so the constraint sees
      // a consistent picture and the move is all-or-nothing.
      await tx
        .update(appointments)
        .set({
          status: "cancelled",
          cancelledAt: now,
          cancellationReason: "Rescheduled",
        })
        .where(
          and(
            eq(appointments.id, appointmentId),
            eq(appointments.teamId, ctx.teamId),
          ),
        );

      const [moved] = await tx
        .insert(appointments)
        .values({
        teamId: ctx.teamId,
        calendarId: calendar.id,
        contactId: existing.contactId,
        conversationId: existing.conversationId,
        // Who made the booking does not change because a teammate moved it.
        bookedBy: existing.bookedBy,
        origin: "replycleverly",
        slot: toSlotRange(startsAt, endsAt),
        status: "confirmed",
        patientName: existing.patientName,
        patientEmail: existing.patientEmail,
        patientPhone: existing.patientPhone,
        notes: existing.notes,
        idempotencyKey: buildIdempotencyKey({
          calendarId: calendar.id,
          startsAt,
        }),
      })
        .returning({ id: appointments.id });

      if (moved) {
        // Moving a hold confirms it, so that is the booking itself.
        await recordAppointmentEvent(tx, {
          teamId: ctx.teamId,
          appointmentId: moved.id,
          calendarId: calendar.id,
          eventType: existing.status === "confirmed" ? "rescheduled" : "booked",
          actor: { type: "agent", userId: ctx.userId },
          previousAppointmentId: appointmentId,
          occurredAt: now,
        });
      }
      return moved?.id;
    });
  } catch (error) {
    if (isOverlapViolation(error) || isDuplicateBooking(error)) {
      return { error: SLOT_TAKEN_REASON };
    }
    console.error("[booking] failed to reschedule appointment", error);
    return { error: "We couldn't move that appointment. Please try again." };
  }

  revalidateBooking();

  if (movedToId) {
    const newId = movedToId;
    after(() =>
      notifyBookingEvent({
        teamId: ctx.teamId,
        appointmentId: newId,
        previousAppointmentId: appointmentId,
        event: "rescheduled",
        alert: false,
      }),
    );
  }

  const appointment = movedToId
    ? await getAppointmentById(ctx.teamId, movedToId)
    : null;

  return {
    success: "Appointment moved.",
    appointment: appointment ?? undefined,
  };
}

/**
 * Correct the customer's details or the notes on a live booking. The time is
 * not touched (that is `rescheduleAppointment`), so no email goes out.
 * Stays available while the booking gate is shut: fixing a typo in a phone
 * number is not taking a new booking.
 */
export async function updateAppointmentDetails(
  teamId: string,
  appointmentId: string,
  input: AppointmentDetailsInput,
): Promise<BookingMutationResult> {
  const ctx = await resolveManageContext(teamId);
  if (isManageError(ctx)) return ctx;

  const patientName = input.patientName?.trim();
  if (!patientName) {
    return { error: "A name is required to book." };
  }

  const existing = await getAppointmentById(ctx.teamId, appointmentId);
  if (!existing) {
    return { error: "That appointment could not be found." };
  }
  if (existing.origin === "provider_sync") {
    return {
      error:
        "This entry comes from a connected calendar. Change it there and it will update here.",
    };
  }
  if (existing.status !== "hold" && existing.status !== "confirmed") {
    return { error: "That appointment has already been closed." };
  }

  await getDb()
    .update(appointments)
    .set({
      patientName,
      patientEmail: input.patientEmail?.trim() || null,
      patientPhone: input.patientPhone?.trim() || null,
      notes: input.notes?.trim() || null,
    })
    .where(
      and(
        eq(appointments.id, appointmentId),
        eq(appointments.teamId, ctx.teamId),
      ),
    );

  revalidateBooking();

  const appointment = await getAppointmentById(ctx.teamId, appointmentId);
  return {
    success: "Appointment updated.",
    appointment: appointment ?? undefined,
  };
}
