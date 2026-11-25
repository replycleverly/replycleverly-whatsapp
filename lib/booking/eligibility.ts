import "server-only";

import { eq } from "drizzle-orm";

import { APP_CONFIG_KEYS, getAppConfigFlag } from "@/lib/app-config";
import { getDb, isDbConfigured } from "@/lib/db";
import { organizations, teams } from "@/lib/db/schema";
import {
  fetchFeatureMinPlans,
  fetchPlanFeaturesFromDb,
} from "@/lib/plans/limits";
import type {
  AppointmentCalendarRow,
  AppointmentResourceRow,
} from "@/lib/db/booking-schema";

import type { BookingEligibility } from "./types";

/**
 * THE rule for whether a booking may be taken. Three questions, asked at three
 * different moments:
 *
 *   1. checkBookingGate(teamId)          — may this BUSINESS book at all?
 *   2. checkResourceEligibility(...)     — is this DOCTOR bookable?
 *   3. checkSlotPolicy(...)              — is this SLOT within policy?
 *
 * They are separate because they are checked at different times and produce
 * different messages. (1) is answered once per turn, (2) when building the list
 * of doctors to offer, and (3) TWICE — once when a slot is offered and again
 * when it is confirmed, because minutes pass in between and the answer can
 * change. The final authority on overlap is neither of these: it is the
 * `appointments_no_overlap` exclusion constraint in the database, which cannot
 * lose a race. Everything here exists to produce a good message instead of a
 * raw 23P01.
 *
 * ── THIS GATE FAILS CLOSED, unlike every other advisory check in the codebase.
 *
 * checkKnowledgeUploadGate fails OPEN, and its comment explains why: a database
 * hiccup must not become an outage of a feature that worked a second ago, and
 * the cost of being wrong is a knowledge row landing late.
 *
 * Booking's cost asymmetry runs the other way. Failing open means confirming an
 * appointment the clinic never recorded: a patient is told 3pm, arrives, and
 * nobody is expecting them. That is worse than any refusal, so on ANY error —
 * unreachable database, unreadable config — this returns `allowed: false` and
 * the caller escalates to a human rather than guessing.
 *
 * Do not "fix" this to match the upload gate.
 */

/** The platform switch is off. Temporary by design, so the copy says so. */
const PLATFORM_DISABLED_REASON =
  "Online booking is temporarily unavailable while we carry out maintenance. Please contact us directly and we'll book you in.";

/** The business's own switch is off — the more actionable message of the two. */
const TEAM_DISABLED_REASON =
  "Online booking is not enabled for this business. Please contact us directly to make an appointment.";

/**
 * The plan does not include booking. Customer-facing (the chat AI repeats it),
 * so it never mentions plans or upgrades — the dashboard shows those separately.
 */
const PLAN_NOT_INCLUDED_REASON =
  "Online booking is not available for this business. Please contact us directly to make an appointment.";

/** Anything unexpected. Never names infrastructure or a vendor. */
const UNAVAILABLE_REASON =
  "We can't confirm appointments at the moment. Please contact us directly and we'll book you in.";

const RESOURCE_INACTIVE_REASON =
  "That person is not taking appointments at the moment.";

const NO_CALENDAR_REASON =
  "That person doesn't have a bookable schedule yet. Please contact us directly to make an appointment.";

const TOO_SOON_REASON =
  "That time is too soon to book online. Please choose a later time, or contact us directly.";

const TOO_FAR_REASON = "That date is further ahead than we can book right now.";

/**
 * May this business take a NEW booking? Three things must all hold:
 *
 *   • the plan includes booking (`smart_booking_enabled`, features.smartBooking).
 *   • app_config `booking.enabled` — the platform, every business at once.
 *   • `teams.is_booking_enabled`   — this business specifically.
 *
 * It gates ADDING and RESCHEDULING only. Viewing the day, cancelling, and
 * marking a no-show all stay available while the gate is shut — a clinic that
 * can no longer take bookings must still be able to manage the ones it has.
 *
 * @param teamId a team id ALREADY validated for the caller's scope
 *   (validateRequestedTeamId). This answers "may this business book", never
 *   "may this user act on this business".
 */
/**
 * Whether the plan of the org that owns `teamId` includes booking, plus the
 * lowest plan that does (title-cased, for upgrade copy). Throws if the team
 * cannot be read, so callers inside a fail-closed path stay closed.
 */
export async function getBookingPlanAccess(
  teamId: string,
): Promise<{ included: boolean; minPlanLabel: string }> {
  const [row] = await getDb()
    .select({ planId: organizations.orgPlanId })
    .from(teams)
    .innerJoin(organizations, eq(organizations.id, teams.orgId))
    .where(eq(teams.id, teamId))
    .limit(1);
  if (!row) throw new Error("team not found");

  const [features, minPlans] = await Promise.all([
    fetchPlanFeaturesFromDb(row.planId ?? "free"),
    fetchFeatureMinPlans(),
  ]);
  const minPlan = minPlans.smartBooking;
  return {
    included: features.smartBooking,
    minPlanLabel: minPlan
      ? minPlan.charAt(0).toUpperCase() + minPlan.slice(1)
      : "a higher",
  };
}

export async function checkBookingGate(
  teamId: string,
): Promise<BookingEligibility> {
  if (!isDbConfigured()) {
    return {
      allowed: false,
      reason: UNAVAILABLE_REASON,
      code: "unavailable",
    };
  }

  try {
    // The business's own switch is checked FIRST because its message stays true
    // after any maintenance ends, whereas "back shortly" would be a promise
    // this business's settings will not keep.
    const db = getDb();
    // Plan first: a downgraded business can still have its own switch on, and
    // "not enabled for this business" would then point at the wrong remedy.
    // (A plan read that errors inside fetchPlanFeaturesFromDb fails open, like
    // the rest of the plan layer; the team read right below, and every other
    // read here, still fail this gate closed on a database error.)
    const plan = await getBookingPlanAccess(teamId);
    if (!plan.included) {
      return {
        allowed: false,
        reason: PLAN_NOT_INCLUDED_REASON,
        code: "plan_not_included",
      };
    }

    const [team] = await db
      .select({ enabled: teams.isBookingEnabled })
      .from(teams)
      .where(eq(teams.id, teamId))
      .limit(1);

    if (!team) {
      return {
        allowed: false,
        reason: UNAVAILABLE_REASON,
        code: "unavailable",
      };
    }

    if (!team.enabled) {
      return {
        allowed: false,
        reason: TEAM_DISABLED_REASON,
        code: "team_disabled",
      };
    }

    const platformEnabled = await getAppConfigFlag(
      APP_CONFIG_KEYS.BOOKING_ENABLED,
    );
    if (!platformEnabled) {
      return {
        allowed: false,
        reason: PLATFORM_DISABLED_REASON,
        code: "platform_disabled",
      };
    }

    return { allowed: true };
  } catch (error) {
    // Fail CLOSED — see the header. A refusal is recoverable; a phantom
    // appointment is not.
    console.error("[booking] eligibility gate failed closed", error);
    return { allowed: false, reason: UNAVAILABLE_REASON, code: "unavailable" };
  }
}

/** Whether the platform switch alone is on (for the settings page's copy). */
export async function isBookingEnabledPlatformWide(): Promise<boolean> {
  try {
    return await getAppConfigFlag(APP_CONFIG_KEYS.BOOKING_ENABLED);
  } catch {
    return false;
  }
}

/**
 * Is this doctor bookable?
 *
 * The rule is `is_deleted = false AND is_active = true`, plus an active
 * calendar. The two resource flags are separate on purpose and checked in that
 * order: `is_deleted` is permanent removal, `is_active` is "not right now".
 * A removed person is reported as simply not found, because from a customer's
 * side they do not work here — saying "not taking appointments at the moment"
 * would imply they are coming back.
 *
 * Pure, because the caller has already loaded the rows it needs — which keeps
 * it usable both when filtering a list and when validating a single write.
 * getBookableResources already excludes deleted rows, so in practice the
 * is_deleted branch fires only for a direct call naming a removed id; it is
 * checked anyway rather than assumed, because this function is the rule.
 */
export function checkResourceEligibility(
  resource: Pick<AppointmentResourceRow, "isActive" | "isDeleted"> | null,
  calendar: Pick<AppointmentCalendarRow, "isActive"> | null,
): BookingEligibility {
  if (!resource || resource.isDeleted) {
    return {
      allowed: false,
      reason: NO_CALENDAR_REASON,
      code: "no_resource",
    };
  }

  if (!resource.isActive) {
    return {
      allowed: false,
      reason: RESOURCE_INACTIVE_REASON,
      code: "resource_inactive",
    };
  }

  if (!calendar) {
    return { allowed: false, reason: NO_CALENDAR_REASON, code: "no_calendar" };
  }

  if (!calendar.isActive) {
    return {
      allowed: false,
      reason: RESOURCE_INACTIVE_REASON,
      code: "calendar_inactive",
    };
  }

  return { allowed: true };
}

/**
 * Is this slot within the calendar's booking policy — far enough ahead, and not
 * beyond the horizon?
 *
 * Checked at OFFER and again at CONFIRM. The gap between the two is where this
 * earns its place: a 2-hour minimum notice can expire while the customer is
 * typing, so a slot that was legitimately offered at 14:02 may be illegal by
 * 14:04. Re-running it is not paranoia, it is the normal case.
 *
 * Whether the slot is free is NOT decided here — that is the exclusion
 * constraint's job, and asking the question in application code would only
 * reintroduce the race it exists to close.
 */
export function checkSlotPolicy(
  startsAt: Date,
  calendar: Pick<AppointmentCalendarRow, "minLeadMinutes" | "maxAdvanceDays">,
  now: Date = new Date(),
): BookingEligibility {
  const leadMs = calendar.minLeadMinutes * 60_000;
  if (startsAt.getTime() - now.getTime() < leadMs) {
    return { allowed: false, reason: TOO_SOON_REASON, code: "too_soon" };
  }

  const horizonMs = calendar.maxAdvanceDays * 24 * 60 * 60_000;
  if (startsAt.getTime() - now.getTime() > horizonMs) {
    return { allowed: false, reason: TOO_FAR_REASON, code: "too_far" };
  }

  return { allowed: true };
}

/** Shown when the overlap constraint rejects a write — somebody got there first. */
export const SLOT_TAKEN_REASON =
  "That time has just been taken. Please choose another slot.";

/** Shown when the requested time is not inside any working window. */
export const OUTSIDE_AVAILABILITY_REASON =
  "That time isn't within the available hours. Please choose one of the offered times.";
