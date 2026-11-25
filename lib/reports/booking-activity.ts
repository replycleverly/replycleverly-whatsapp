import "server-only";

import { and, eq, inArray, sql, type SQL } from "drizzle-orm";

import { getDb, isDbConfigured } from "@/lib/db";
import { userProfile } from "@/lib/db/schema";
import { apiKeys } from "@/lib/db/integrations-schema";
import {
  appointmentCalendars,
  appointmentResources,
  type AppointmentEventActor,
  type AppointmentEventType,
} from "@/lib/db/booking-schema";
import { isValidTimeZone } from "@/lib/booking/timezone";
import { resolveAgentDisplayName } from "@/lib/conversations/format";

/**
 * Booking activity for Reports → Bookings: how many bookings, cancellations
 * and reschedules were made per period, per person (who acted) and per
 * resource (whose calendar). Read from `appointment_events`, the append-only
 * log the booking mutations write — `appointments` alone cannot tell a
 * reschedule from a cancellation, nor say which teammate acted.
 */

export const BOOKING_REPORT_PERIODS = ["day", "week", "month", "year"] as const;
export type BookingReportPeriod = (typeof BOOKING_REPORT_PERIODS)[number];

export function parseBookingReportPeriod(
  value: string | string[] | undefined,
): BookingReportPeriod {
  const raw = Array.isArray(value) ? value[0] : value;
  return (BOOKING_REPORT_PERIODS as readonly string[]).includes(raw ?? "")
    ? (raw as BookingReportPeriod)
    : "day";
}

/**
 * The report window as calendar days, read in the business's zone.
 * `from` is inclusive; `to` is inclusive, or null for "through today".
 */
export type BookingReportWindow = { from: string; to: string | null };

/** One aggregated cell: this many events of one type, in one period, by one actor on one resource. */
export type BookingActivityRow = {
  /** Period start in the business's zone, `YYYY-MM-DD`. */
  period: string;
  eventType: AppointmentEventType;
  /** Stable key of who acted — see `actors`. */
  actorKey: string;
  resourceId: string;
  count: number;
};

export type BookingActivityReport = {
  period: BookingReportPeriod;
  timezone: string;
  /**
   * Every period touching the window, oldest first, `YYYY-MM-DD` — including
   * empty ones. The first and last may be only partly inside the window.
   */
  periods: string[];
  rows: BookingActivityRow[];
  actors: Record<string, { name: string; kind: AppointmentEventActor }>;
  resources: Record<string, { name: string; removed: boolean }>;
};

/** Truncation to the start of a period, in local wall-clock time. Weeks start on Sunday. */
function truncLocal(period: BookingReportPeriod, local: SQL): SQL {
  switch (period) {
    case "day":
      return sql`date_trunc('day', ${local})`;
    case "week":
      return sql`(date_trunc('week', ${local} + interval '1 day') - interval '1 day')`;
    case "month":
      return sql`date_trunc('month', ${local})`;
    case "year":
      return sql`date_trunc('year', ${local})`;
  }
}

const STEP: Record<BookingReportPeriod, string> = {
  day: "1 day",
  week: "7 days",
  month: "1 month",
  year: "1 year",
};

function actorKeyOf(
  actorType: AppointmentEventActor,
  actorUserId: string | null,
  apiKeyId: string | null,
): string {
  if (actorType === "agent") return actorUserId ? `agent:${actorUserId}` : "agent";
  if (actorType === "api") return apiKeyId ? `api:${apiKeyId}` : "api";
  return "ai";
}

/**
 * The zone a business's days are counted in. Businesses have no zone of their
 * own; their calendars do, so the most common one among them is used.
 */
async function resolveReportTimezone(teamId: string): Promise<string> {
  const db = getDb();
  const rows = await db
    .select({
      timezone: appointmentCalendars.timezone,
      n: sql<number>`count(*)::int`.as("n"),
    })
    .from(appointmentCalendars)
    .where(eq(appointmentCalendars.teamId, teamId))
    .groupBy(appointmentCalendars.timezone)
    .orderBy(sql`count(*) desc`)
    .limit(1);
  const zone = rows[0]?.timezone;
  return zone && isValidTimeZone(zone) ? zone : "UTC";
}

export async function getBookingActivityReport(
  teamId: string,
  period: BookingReportPeriod,
  window: BookingReportWindow,
): Promise<BookingActivityReport> {
  const empty: BookingActivityReport = {
    period,
    timezone: "UTC",
    periods: [],
    rows: [],
    actors: {},
    resources: {},
  };
  if (!isDbConfigured()) return empty;

  const db = getDb();
  const timezone = await resolveReportTimezone(teamId);

  // From a fixed table above, never from the request. The window's days are
  // validated yyyy-mm-dd strings and go in as parameters.
  const step = sql.raw(`interval '${STEP[period]}'`);
  const nowLocal = sql`(now() at time zone ${timezone})`;
  // Local wall-clock bounds: [fromLocal, toLocal).
  const fromLocal = sql`(${window.from}::date)::timestamp`;
  const toLocal = window.to
    ? sql`((${window.to}::date) + 1)::timestamp`
    : sql`(date_trunc('day', ${nowLocal}) + interval '1 day')`;
  const firstStart = truncLocal(period, fromLocal);
  const lastStart = truncLocal(period, sql`(${toLocal} - interval '1 day')`);
  const eventLocal = sql`(e.occurred_at at time zone ${timezone})`;

  // Raw column references: the queries alias their tables, and a Drizzle
  // column renders as "appointment_events"."…", which Postgres rejects
  // against an alias. Grouped by position so the parameterised bucket
  // expression does not have to repeat verbatim in GROUP BY.
  const [eventRows, periodRows] = await Promise.all([
    db.execute(sql`
      select to_char(${truncLocal(period, eventLocal)}, 'YYYY-MM-DD') as period,
             e.event_type, e.actor_type, e.actor_user_id, e.api_key_id,
             c.resource_id,
             count(*)::int as n
      from appointment_events e
      join appointment_calendars c on c.id = e.calendar_id
      where e.team_id = ${teamId}
        and e.occurred_at >= (${fromLocal} at time zone ${timezone})
        and e.occurred_at < (${toLocal} at time zone ${timezone})
      group by 1, 2, 3, 4, 5, 6
    `),
    db.execute(sql`
      select to_char(p, 'YYYY-MM-DD') as period
      from generate_series(${firstStart}, ${lastStart}, ${step}) as p
      order by p
    `),
  ]);

  const rows: BookingActivityRow[] = [];
  const agentIds = new Set<string>();
  const keyIds = new Set<string>();
  const resourceIds = new Set<string>();
  const actors: BookingActivityReport["actors"] = {};

  for (const raw of eventRows as unknown as Array<Record<string, unknown>>) {
    const actorType = String(raw.actor_type) as AppointmentEventActor;
    const actorUserId = raw.actor_user_id ? String(raw.actor_user_id) : null;
    const apiKeyId = raw.api_key_id ? String(raw.api_key_id) : null;
    const actorKey = actorKeyOf(actorType, actorUserId, apiKeyId);
    const resourceId = String(raw.resource_id);

    if (actorType === "agent" && actorUserId) agentIds.add(actorUserId);
    if (actorType === "api" && apiKeyId) keyIds.add(apiKeyId);
    resourceIds.add(resourceId);

    if (!actors[actorKey]) {
      actors[actorKey] = {
        kind: actorType,
        name:
          actorType === "ai"
            ? "AI assistant"
            : actorType === "api"
              ? "Booking API"
              : "Team member (not recorded)",
      };
    }

    rows.push({
      period: String(raw.period),
      eventType: String(raw.event_type) as AppointmentEventType,
      actorKey,
      resourceId,
      count: Number(raw.n) || 0,
    });
  }

  const [profiles, keys, resourceRows] = await Promise.all([
    agentIds.size
      ? db
          .select({
            id: userProfile.id,
            displayName: userProfile.displayName,
            emailId: userProfile.emailId,
          })
          .from(userProfile)
          .where(inArray(userProfile.id, [...agentIds]))
      : [],
    keyIds.size
      ? db
          .select({ id: apiKeys.id, name: apiKeys.name })
          .from(apiKeys)
          .where(and(inArray(apiKeys.id, [...keyIds]), eq(apiKeys.teamId, teamId)))
      : [],
    resourceIds.size
      ? db
          .select({
            id: appointmentResources.id,
            name: appointmentResources.displayName,
            isDeleted: appointmentResources.isDeleted,
          })
          .from(appointmentResources)
          .where(
            and(
              inArray(appointmentResources.id, [...resourceIds]),
              eq(appointmentResources.teamId, teamId),
            ),
          )
      : [],
  ]);

  for (const profile of profiles) {
    const key = `agent:${profile.id}`;
    if (actors[key]) actors[key].name = resolveAgentDisplayName(profile);
  }
  for (const apiKey of keys) {
    const key = `api:${apiKey.id}`;
    if (actors[key]) actors[key].name = `API · ${apiKey.name}`;
  }
  // A member or key that has since been removed keeps a readable label.
  for (const [key, actor] of Object.entries(actors)) {
    if (key.startsWith("agent:") && actor.name === "Team member (not recorded)") {
      actor.name = "Former team member";
    }
  }

  const resources: BookingActivityReport["resources"] = {};
  for (const id of resourceIds) {
    resources[id] = { name: "Removed resource", removed: true };
  }
  for (const resource of resourceRows) {
    resources[resource.id] = {
      name: resource.name,
      removed: resource.isDeleted,
    };
  }

  return {
    period,
    timezone,
    periods: (periodRows as unknown as Array<Record<string, unknown>>).map(
      (row) => String(row.period),
    ),
    rows,
    actors,
    resources,
  };
}
