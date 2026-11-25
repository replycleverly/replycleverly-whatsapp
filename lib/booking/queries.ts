import "server-only";

import { and, asc, desc, eq, inArray, sql } from "drizzle-orm";

import { getDb, isDbConfigured } from "@/lib/db";
import { teams, type EmailDeliveryRow } from "@/lib/db/schema";
import { getLatestBookingEmails } from "@/lib/email/deliveries";
import {
  appointmentCalendars,
  appointmentResources,
  appointments,
} from "@/lib/db/booking-schema";
import { loadBusinessAccessContext } from "@/lib/business/queries";
import { validateRequestedTeamId } from "@/lib/team/validation";

import {
  checkBookingGate,
  getBookingPlanAccess,
  isBookingEnabledPlatformWide,
} from "./eligibility";
import { loadExceptionsByCalendar, loadRulesByCalendar } from "./availability";
import { canManageBooking, canViewBooking } from "./permissions";
import { parseSlotRange } from "./slot";
import { addZonedDays, startOfZonedDay } from "./timezone";
import type {
  BookingEmailNotice,
  AppointmentRecord,
  AppointmentsSettingsData,
  BookableResource,
  BookingPageData,
  BookingPageError,
  BookingViewKey,
} from "./types";

/** How far ahead "Upcoming" looks. */
const UPCOMING_DAYS = 7;
/** A hold this close to lapsing is surfaced in Needs Attention. */
const HOLD_WARNING_MINUTES = 10;
/** Rows per page on the booking lists. */
export const BOOKING_PAGE_SIZE = 25;

type AccessOk = {
  teamId: string;
  teamName: string;
  canManage: boolean;
};

/**
 * Resolve team scope + permission for any Booking read.
 *
 * Order matters and matches the rest of the codebase: validateRequestedTeamId
 * decides whether this user may act on this business AT ALL, and only then is
 * the feature permission consulted. Swapping them would leak the existence of
 * another tenant's team through the error message.
 */
async function resolveAccess(
  teamId: string,
): Promise<AccessOk | BookingPageError> {
  if (!isDbConfigured()) {
    return { message: "Database is not configured." };
  }

  const teamScope = await validateRequestedTeamId(teamId);
  if (!teamScope.ok) {
    return { message: teamScope.error, denied: true };
  }

  const access = await loadBusinessAccessContext({
    profileUserId: teamScope.profileUserId,
    profileOrgId: teamScope.orgId,
    isOrgLevel: teamScope.isOrgLevel,
    isTeamLevel: !teamScope.isOrgLevel,
  });

  if (!canViewBooking(access)) {
    return {
      message: "You do not have permission to view booking.",
      denied: true,
    };
  }

  const db = getDb();
  const [teamRow] = await db
    .select({ name: teams.name })
    .from(teams)
    .where(eq(teams.id, teamScope.teamId))
    .limit(1);

  return {
    teamId: teamScope.teamId,
    teamName: teamRow?.name ?? "this business",
    canManage: canManageBooking(access),
  };
}

function isAccessError(
  value: AccessOk | BookingPageError,
): value is BookingPageError {
  return "message" in value;
}

/**
 * Resources with their calendar and rules, for a team.
 *
 * `is_deleted = false` is imposed HERE rather than left to each caller. Every
 * screen, every mutation's lookup and the booking gate all read through this
 * one function, so a soft-deleted person cannot reappear because somebody
 * forgot the predicate — which is the usual way a soft delete rots.
 */
export async function getBookableResources(
  teamId: string,
): Promise<BookableResource[]> {
  const db = getDb();

  const rows = await db
    .select({
      resource: appointmentResources,
      calendar: appointmentCalendars,
    })
    .from(appointmentResources)
    .leftJoin(
      appointmentCalendars,
      eq(appointmentCalendars.resourceId, appointmentResources.id),
    )
    .where(
      and(
        eq(appointmentResources.teamId, teamId),
        eq(appointmentResources.isDeleted, false),
      ),
    )
    .orderBy(asc(appointmentResources.displayName));

  const calendarIds = rows
    .map((row) => row.calendar?.id)
    .filter((id): id is string => Boolean(id));

  const [rulesByCalendar, exceptionsByCalendar, upcomingByCalendar] =
    await Promise.all([
      loadRulesByCalendar(calendarIds),
      loadExceptionsByCalendar(calendarIds),
      countUpcomingByCalendar(calendarIds),
    ]);

  return rows.map(({ resource, calendar }) => ({
    id: resource.id,
    displayName: resource.displayName,
    specialty: resource.specialty,
    description: resource.description,
    isActive: resource.isActive,
    isDeleted: resource.isDeleted,
    deletedAt: resource.deletedAt?.toISOString() ?? null,
    createdAt: resource.createdAt.toISOString(),
    calendar: calendar
      ? {
          id: calendar.id,
          timezone: calendar.timezone,
          provider: calendar.provider,
          externalRef: calendar.externalRef,
          slotMinutes: calendar.slotMinutes,
          minLeadMinutes: calendar.minLeadMinutes,
          maxAdvanceDays: calendar.maxAdvanceDays,
          isActive: calendar.isActive,
          rules: rulesByCalendar.get(calendar.id) ?? [],
          exceptions: exceptionsByCalendar.get(calendar.id) ?? [],
        }
      : null,
    upcomingAppointments: calendar
      ? (upcomingByCalendar.get(calendar.id) ?? 0)
      : 0,
  }));
}

/**
 * Appointments still ahead, per calendar.
 *
 * A separate grouped query rather than a correlated fragment in the select
 * above: per CLAUDE.md a correlated `sql` in `select({...})` silently maps to
 * undefined without `.as()`, and here that would render as "0 upcoming" on a
 * delete confirmation — the one place a wrong zero is expensive.
 */
async function countUpcomingByCalendar(
  calendarIds: string[],
): Promise<Map<string, number>> {
  const counts = new Map<string, number>();
  if (calendarIds.length === 0) return counts;

  const db = getDb();
  const rows = await db
    .select({
      calendarId: appointments.calendarId,
      count: sql<number>`count(*)::int`.as("count"),
    })
    .from(appointments)
    .where(
      and(
        inArray(appointments.calendarId, calendarIds),
        // Only live bookings — a cancelled or completed one is history, and
        // losing it to a cascade costs nobody an appointment they are expecting.
        sql`${appointments.status} in ('hold', 'confirmed')`,
        sql`upper(${appointments.slot}) > now()`,
      ),
    )
    .groupBy(appointments.calendarId);

  for (const row of rows) {
    counts.set(row.calendarId, row.count);
  }

  return counts;
}

type AppointmentJoinRow = {
  appointment: typeof appointments.$inferSelect;
  resourceId: string;
  resourceName: string;
  resourceSpecialty: string | null;
  timezone: string;
};

function mapAppointment(row: AppointmentJoinRow): AppointmentRecord | null {
  const parsed = parseSlotRange(row.appointment.slot);
  if (!parsed) return null;

  return {
    id: row.appointment.id,
    calendarId: row.appointment.calendarId,
    resourceId: row.resourceId,
    resourceName: row.resourceName,
    resourceSpecialty: row.resourceSpecialty,
    timezone: row.timezone,
    startsAt: parsed.startsAt.toISOString(),
    endsAt: parsed.endsAt.toISOString(),
    status: row.appointment.status,
    bookedBy: row.appointment.bookedBy,
    origin: row.appointment.origin,
    holdExpiresAt: row.appointment.holdExpiresAt?.toISOString() ?? null,
    patientName: row.appointment.patientName,
    patientEmail: row.appointment.patientEmail,
    patientPhone: row.appointment.patientPhone,
    notes: row.appointment.notes,
    contactId: row.appointment.contactId,
    conversationId: row.appointment.conversationId,
    cancelledAt: row.appointment.cancelledAt?.toISOString() ?? null,
    cancellationReason: row.appointment.cancellationReason,
    createdAt: row.appointment.createdAt.toISOString(),
  };
}

function baseAppointmentQuery() {
  const db = getDb();
  return db
    .select({
      appointment: appointments,
      resourceId: appointmentResources.id,
      resourceName: appointmentResources.displayName,
      resourceSpecialty: appointmentResources.specialty,
      timezone: appointmentCalendars.timezone,
    })
    .from(appointments)
    .innerJoin(
      appointmentCalendars,
      eq(appointmentCalendars.id, appointments.calendarId),
    )
    .innerJoin(
      appointmentResources,
      // The join itself carries the soft-delete filter, so no appointment view
      // can surface a removed person's rows by forgetting a predicate.
      and(
        eq(appointmentResources.id, appointmentCalendars.resourceId),
        eq(appointmentResources.isDeleted, false),
      ),
    );
}

/**
 * The rows one view selects, as a predicate — shared by the page query and the
 * count so the two can never disagree about what is in the view.
 */
function viewPredicate(
  teamId: string,
  view: BookingViewKey,
  timeZone: string,
  now: Date,
) {
  const startOfToday = startOfZonedDay(now, timeZone);
  const endOfToday = addZonedDays(startOfToday, 1, timeZone);
  const endOfUpcoming = addZonedDays(startOfToday, UPCOMING_DAYS, timeZone);

  if (view === "today") {
    return and(
      eq(appointments.teamId, teamId),
      sql`lower(${appointments.slot}) >= ${startOfToday.toISOString()}`,
      sql`lower(${appointments.slot}) < ${endOfToday.toISOString()}`,
    );
  }
  if (view === "upcoming") {
    return and(
      eq(appointments.teamId, teamId),
      sql`lower(${appointments.slot}) >= ${startOfToday.toISOString()}`,
      sql`lower(${appointments.slot}) < ${endOfUpcoming.toISOString()}`,
      sql`${appointments.status} in ('hold', 'confirmed')`,
    );
  }
  if (view === "attention") {
    return and(eq(appointments.teamId, teamId), attentionPredicate(now));
  }
  return eq(appointments.teamId, teamId);
}

export type AppointmentPage = {
  items: AppointmentRecord[];
  page: number;
  pageSize: number;
  /** Rows in the whole view, not just this page. */
  total: number;
};

/**
 * One page of appointments for a view, plus the view's total.
 *
 * Ordered soonest-first, ascending — the opposite of every other list in the
 * dashboard, and for the same reason the Unassigned inbox is oldest-first: the
 * 9:30 appointment matters more than the one that happened to be booked most
 * recently. All Bookings is the exception: it is history, so newest first.
 *
 * Paged on the server because the table grows with every booking a clinic
 * ever takes; "All Bookings" was capped at 200 rows and silently dropped the
 * rest, which is exactly what an audit view must not do. A page past the end
 * is clamped to the last one, so a refresh after a cancel never lands on an
 * empty page.
 */
export async function getAppointmentsForView(
  teamId: string,
  view: BookingViewKey,
  timeZone: string,
  now: Date = new Date(),
  paging: { page?: number; pageSize?: number } = {},
): Promise<AppointmentPage> {
  const pageSize = Math.max(
    1,
    Math.min(paging.pageSize ?? BOOKING_PAGE_SIZE, 100),
  );
  const predicate = viewPredicate(teamId, view, timeZone, now);
  const db = getDb();

  const [countRow] = await db
    .select({ count: sql<number>`count(*)::int`.as("count") })
    .from(appointments)
    .innerJoin(
      appointmentCalendars,
      eq(appointmentCalendars.id, appointments.calendarId),
    )
    .innerJoin(
      appointmentResources,
      and(
        eq(appointmentResources.id, appointmentCalendars.resourceId),
        eq(appointmentResources.isDeleted, false),
      ),
    )
    .where(predicate);
  const total = countRow?.count ?? 0;

  const lastPage = Math.max(1, Math.ceil(total / pageSize));
  const page = Math.min(Math.max(1, Math.floor(paging.page ?? 1)), lastPage);

  const rows = await baseAppointmentQuery()
    .where(predicate)
    .orderBy(
      view === "all"
        ? desc(sql`lower(${appointments.slot})`)
        : asc(sql`lower(${appointments.slot})`),
    )
    .limit(pageSize)
    .offset((page - 1) * pageSize);

  return {
    items: rows
      .map(mapAppointment)
      .filter((record): record is AppointmentRecord => record !== null),
    page,
    pageSize,
    total,
  };
}

/**
 * What Needs Attention collects. This is the watchdog screen — if it is empty
 * the feature is healthy, and if nobody ever looks at it the failures are
 * silent, which is the worst outcome for a feature that makes promises to
 * patients.
 *
 *  • a hold about to lapse (the customer never confirmed)
 *  • a hold that already lapsed but was never swept
 *  • a past appointment still sitting at hold/confirmed — somebody has to say
 *    whether it happened, and an un-reconciled row hides a no-show
 */
function attentionPredicate(now: Date) {
  const warnAt = new Date(now.getTime() + HOLD_WARNING_MINUTES * 60_000);

  return sql`(
    (${appointments.status} = 'hold' and ${appointments.holdExpiresAt} <= ${warnAt.toISOString()})
    or (${appointments.status} in ('hold', 'confirmed') and upper(${appointments.slot}) < ${now.toISOString()})
  )`;
}

async function countNeedingAttention(
  teamId: string,
  now: Date,
): Promise<number> {
  const db = getDb();
  const [row] = await db
    .select({ count: sql<number>`count(*)::int`.as("count") })
    .from(appointments)
    .innerJoin(
      appointmentCalendars,
      eq(appointmentCalendars.id, appointments.calendarId),
    )
    .innerJoin(
      appointmentResources,
      and(
        eq(appointmentResources.id, appointmentCalendars.resourceId),
        eq(appointmentResources.isDeleted, false),
      ),
    )
    .where(and(eq(appointments.teamId, teamId), attentionPredicate(now)));

  return row?.count ?? 0;
}

export async function getBookingPageData(
  teamId: string,
  view: BookingViewKey,
  page = 1,
): Promise<BookingPageData | BookingPageError> {
  const access = await resolveAccess(teamId);
  if (isAccessError(access)) return access;

  const now = new Date();
  const resources = await getBookableResources(access.teamId);

  // Render times in the first configured calendar's zone. A single business is
  // one clinic in one place; when that stops being true this becomes a per-row
  // timezone, which is why every record already carries its own.
  const timeZone =
    resources.find((resource) => resource.calendar)?.calendar?.timezone ??
    "UTC";

  const db = getDb();
  const [
    appointmentsForView,
    gate,
    attentionCount,
    teamRow,
    platformEnabled,
    plan,
  ] = await Promise.all([
      getAppointmentsForView(access.teamId, view, timeZone, now, { page }),
      checkBookingGate(access.teamId),
      countNeedingAttention(access.teamId, now),
      db
        .select({ enabled: teams.isBookingEnabled })
        .from(teams)
        .where(eq(teams.id, access.teamId))
        .limit(1),
      isBookingEnabledPlatformWide(),
      getBookingPlanAccess(access.teamId),
    ]);

  // Whether the owner was emailed about each booking — a failed or unsent
  // notice is something the owner needs to see next to the booking itself.
  const emails = await getLatestBookingEmails(
    access.teamId,
    appointmentsForView.items.map((item) => item.id),
  ).catch((error) => {
    console.error("[booking] email notice lookup failed", error);
    return new Map<string, EmailDeliveryRow>();
  });
  const appointments = appointmentsForView.items.map((item) => {
    const email = emails.get(item.id);
    return email
      ? {
          ...item,
          emailNotice: {
            kind: email.kind as BookingEmailNotice["kind"],
            status: email.status,
            recipient: email.recipient,
            error: email.error,
            at: email.createdAt.toISOString(),
          },
        }
      : item;
  });

  return {
    teamId: access.teamId,
    teamName: access.teamName,
    view,
    appointments,
    pagination: {
      page: appointmentsForView.page,
      pageSize: appointmentsForView.pageSize,
      total: appointmentsForView.total,
    },
    resources,
    canManage: access.canManage,
    gate,
    // Read separately from `gate` on purpose: the toggle reflects what this
    // business chose, which stays true even while the platform switch overrides
    // it during maintenance. Rendering the combined verdict on the control would
    // make an operator's own setting appear to flip itself off.
    isBookingEnabled: teamRow[0]?.enabled ?? false,
    platformEnabled,
    plan,
    attentionCount,
  };
}

export async function getAppointmentsSettingsData(
  teamId: string,
): Promise<AppointmentsSettingsData | BookingPageError> {
  const access = await resolveAccess(teamId);
  if (isAccessError(access)) return access;

  const db = getDb();
  const [resources, teamRow, platformEnabled, plan] = await Promise.all([
    getBookableResources(access.teamId),
    db
      .select({ enabled: teams.isBookingEnabled })
      .from(teams)
      .where(eq(teams.id, access.teamId))
      .limit(1),
    isBookingEnabledPlatformWide(),
    getBookingPlanAccess(access.teamId),
  ]);

  return {
    teamId: access.teamId,
    teamName: access.teamName,
    resources,
    canManage: access.canManage,
    isBookingEnabled: teamRow[0]?.enabled ?? false,
    platformEnabled,
    plan,
  };
}

/** One appointment by id, scoped to the team. Used after a mutation. */
export async function getAppointmentById(
  teamId: string,
  appointmentId: string,
): Promise<AppointmentRecord | null> {
  const rows = await baseAppointmentQuery().where(
    and(eq(appointments.teamId, teamId), eq(appointments.id, appointmentId)),
  );

  const [row] = rows;
  return row ? mapAppointment(row) : null;
}
