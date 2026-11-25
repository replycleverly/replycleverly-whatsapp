/**
 * Booking schema: bookable resources, their calendars, recurring availability,
 * exceptions, and appointments. Mirror of
 * supabase/migrations/20260920000000_booking_foundation.sql.
 *
 * Two things this schema deliberately does NOT hold:
 *
 *  - Free slots. Availability is computed at the moment of asking (rules −
 *    exceptions − appointments) or fetched live from a connected provider.
 *    A stored "3pm is free" is wrong the instant somebody books it, and the AI
 *    would quote it to a customer anyway.
 *  - Anything derived straight from the knowledge base. KB rows are chunked,
 *    extracted asynchronously and re-keyed on re-ingestion, so an appointment
 *    cannot hang a foreign key on one. KB answers questions; this takes
 *    commitments.
 *
 * String enums are plain text + CHECK in the DB (see the migration for why),
 * so they are typed here with `$type<…>()` rather than pgEnum.
 */
import { sql } from "drizzle-orm";
import {
  boolean,
  customType,
  index,
  integer,
  jsonb,
  pgTable,
  smallint,
  text,
  time,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";

import { contacts, conversations, teams } from "./schema";
import { createUuidV7 } from "../uuid";

/**
 * Postgres `tstzrange`, read and written as its text form
 * (`["2026-09-21 15:00:00+00","2026-09-21 15:30:00+00")`). Callers should build
 * and parse it through lib/booking/slot.ts rather than by hand.
 */
const tstzrange = customType<{ data: string }>({
  dataType() {
    return "tstzrange";
  },
});

const citext = customType<{ data: string }>({
  dataType() {
    return "citext";
  },
});

/** Status values a booking may hold. Only `hold` and `confirmed` occupy time. */
export const APPOINTMENT_STATUSES = [
  "hold",
  "confirmed",
  "cancelled",
  "no_show",
  "completed",
] as const;
export type AppointmentStatus = (typeof APPOINTMENT_STATUSES)[number];

/** Who decided on the booking. Distinct from where the row came from. */
export const APPOINTMENT_BOOKED_BY = ["ai", "agent", "customer"] as const;
export type AppointmentBookedBy = (typeof APPOINTMENT_BOOKED_BY)[number];

/**
 * Where the row came from. `provider_sync` rows are mirrored from a connected
 * calendar — they block time so the AI cannot double-book over them, but they
 * are not bookings and get no reminders, no emails and no patient record.
 */
export const APPOINTMENT_ORIGINS = ["replycleverly", "provider_sync"] as const;
export type AppointmentOrigin = (typeof APPOINTMENT_ORIGINS)[number];

/** Which system is authoritative for a calendar's slots. */
export const CALENDAR_PROVIDERS = [
  "internal",
  "google",
  "calcom",
  "external_api",
] as const;
export type CalendarProvider = (typeof CALENDAR_PROVIDERS)[number];

/**
 * A bookable entity — typically a doctor. Created and confirmed by a human
 * (optionally pre-filled from an uploaded list), never written directly by the
 * extraction pipeline.
 */
export const appointmentResources = pgTable(
  "appointment_resources",
  {
    id: uuid("id").$defaultFn(createUuidV7).primaryKey(),
    teamId: uuid("team_id")
      .notNull()
      .references(() => teams.id, { onDelete: "cascade" }),
    displayName: text("display_name").notNull(),
    /** "ENT", "Dermatology" — a real column, so specialty questions are a query. */
    specialty: text("specialty"),
    description: text("description"),
    /** Temporary: false = not taking new bookings right now, still visible. */
    isActive: boolean("is_active").notNull().default(true),
    /**
     * Soft delete. true = gone from this business: excluded from every query,
     * with the row, its calendar, hours and appointments all kept so history
     * survives and the removal is reversible. Distinct from `isActive`, which
     * is the temporary switch.
     */
    isDeleted: boolean("is_deleted").notNull().default(false),
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
    metadata: jsonb("metadata").notNull().default({}),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }),
  },
  (table) => [
    index("appointment_resources_team_active_idx").on(
      table.teamId,
      table.isActive,
    ),
  ],
);

/**
 * One calendar per resource. The 1-1 is a unique constraint rather than a fused
 * table because a calendar must exist and be queryable while it holds no
 * appointments — that is exactly what an availability question reads.
 */
export const appointmentCalendars = pgTable(
  "appointment_calendars",
  {
    id: uuid("id").$defaultFn(createUuidV7).primaryKey(),
    teamId: uuid("team_id")
      .notNull()
      .references(() => teams.id, { onDelete: "cascade" }),
    resourceId: uuid("resource_id")
      .notNull()
      .references(() => appointmentResources.id, { onDelete: "cascade" }),
    /** IANA zone of the CLINIC, not the visitor. */
    timezone: text("timezone").notNull().default("UTC"),
    provider: text("provider")
      .$type<CalendarProvider>()
      .notNull()
      .default("internal"),
    externalRef: text("external_ref"),
    slotMinutes: integer("slot_minutes").notNull().default(30),
    /** Minimum notice — stops "book me in five minutes". */
    minLeadMinutes: integer("min_lead_minutes").notNull().default(120),
    /** Booking horizon — stops a booking against a rota nobody has set yet. */
    maxAdvanceDays: integer("max_advance_days").notNull().default(60),
    isActive: boolean("is_active").notNull().default(true),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }),
  },
  (table) => [
    uniqueIndex("appointment_calendars_resource_unique").on(table.resourceId),
    index("appointment_calendars_team_idx").on(table.teamId, table.isActive),
  ],
);

/**
 * "Works Mon–Thu, 09:00–17:00". Local wall-clock times against the calendar's
 * timezone, not instants, so the rule survives a DST change.
 */
export const appointmentAvailabilityRules = pgTable(
  "appointment_availability_rules",
  {
    id: uuid("id").$defaultFn(createUuidV7).primaryKey(),
    teamId: uuid("team_id")
      .notNull()
      .references(() => teams.id, { onDelete: "cascade" }),
    calendarId: uuid("calendar_id")
      .notNull()
      .references(() => appointmentCalendars.id, { onDelete: "cascade" }),
    /** 0 = Sunday … 6 = Saturday, matching EXTRACT(DOW). */
    weekday: smallint("weekday").notNull(),
    startTime: time("start_time").notNull(),
    endTime: time("end_time").notNull(),
    isActive: boolean("is_active").notNull().default(true),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }),
  },
  (table) => [
    index("appointment_availability_rules_calendar_idx").on(
      table.calendarId,
      table.weekday,
    ),
  ],
);

/** Leave, holidays, one-off blocks — subtracted from the recurring rules. */
export const appointmentExceptions = pgTable(
  "appointment_exceptions",
  {
    id: uuid("id").$defaultFn(createUuidV7).primaryKey(),
    teamId: uuid("team_id")
      .notNull()
      .references(() => teams.id, { onDelete: "cascade" }),
    calendarId: uuid("calendar_id")
      .notNull()
      .references(() => appointmentCalendars.id, { onDelete: "cascade" }),
    period: tstzrange("period").notNull(),
    reason: text("reason"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }),
  },
  (table) => [index("appointment_exceptions_calendar_idx").on(table.calendarId)],
);

/**
 * A booking. Double-booking is prevented by the `appointments_no_overlap` GiST
 * exclusion constraint in the database, not by a check-then-insert in
 * application code — that loses the race between two visitors converging on the
 * same slot.
 */
export const appointments = pgTable(
  "appointments",
  {
    id: uuid("id").$defaultFn(createUuidV7).primaryKey(),
    teamId: uuid("team_id")
      .notNull()
      .references(() => teams.id, { onDelete: "cascade" }),
    calendarId: uuid("calendar_id")
      .notNull()
      .references(() => appointmentCalendars.id, { onDelete: "cascade" }),
    contactId: uuid("contact_id").references(() => contacts.id, {
      onDelete: "set null",
    }),
    conversationId: uuid("conversation_id").references(() => conversations.id, {
      onDelete: "set null",
    }),
    bookedBy: text("booked_by")
      .$type<AppointmentBookedBy>()
      .notNull()
      .default("agent"),
    origin: text("origin")
      .$type<AppointmentOrigin>()
      .notNull()
      .default("replycleverly"),
    slot: tstzrange("slot").notNull(),
    status: text("status").$type<AppointmentStatus>().notNull().default("hold"),
    holdExpiresAt: timestamp("hold_expires_at", { withTimezone: true }),
    /** Snapshotted: an appointment records what was agreed at the time. */
    patientName: text("patient_name"),
    patientEmail: citext("patient_email"),
    patientPhone: text("patient_phone"),
    notes: text("notes"),
    externalEventId: text("external_event_id"),
    idempotencyKey: text("idempotency_key").notNull(),
    cancelledAt: timestamp("cancelled_at", { withTimezone: true }),
    cancellationReason: text("cancellation_reason"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }),
  },
  (table) => [
    // Partial: only live rows dedupe. A cancelled hold or booking must not
    // keep its slot's key reserved (20260921000200_…_live_rows_only.sql).
    uniqueIndex("appointments_idempotency_live_unique")
      .on(table.teamId, table.idempotencyKey)
      .where(sql`status in ('hold', 'confirmed')`),
    index("appointments_calendar_idx").on(table.calendarId),
    index("appointments_contact_idx").on(table.contactId),
  ],
);

export type AppointmentResourceRow = typeof appointmentResources.$inferSelect;
export type AppointmentCalendarRow = typeof appointmentCalendars.$inferSelect;
export type AppointmentAvailabilityRuleRow =
  typeof appointmentAvailabilityRules.$inferSelect;
export type AppointmentExceptionRow = typeof appointmentExceptions.$inferSelect;
export type AppointmentRow = typeof appointments.$inferSelect;

/**
 * `lower(slot)` / `upper(slot)` as selectable expressions. Correlated sql
 * fragments in a `select({...})` MUST carry `.as(...)` or the field silently
 * maps to undefined.
 */
export const slotStart = sql<string>`lower(${appointments.slot})`;
export const slotEnd = sql<string>`upper(${appointments.slot})`;

/** What happened to a booking. See appointment_events in the migration. */
export const APPOINTMENT_EVENT_TYPES = [
  "booked",
  "cancelled",
  "rescheduled",
] as const;
export type AppointmentEventType = (typeof APPOINTMENT_EVENT_TYPES)[number];

/** Who did it: the AI in chat, a teammate in the dashboard, or an API key. */
export const APPOINTMENT_EVENT_ACTORS = ["ai", "agent", "api"] as const;
export type AppointmentEventActor = (typeof APPOINTMENT_EVENT_ACTORS)[number];

/**
 * Append-only log of booking actions, for the Booking reports. Mirror of
 * supabase/migrations/20260925000000_appointment_events.sql.
 *
 * A reschedule is ONE `rescheduled` row on the new appointment, with
 * `previousAppointmentId` naming the one it replaced — never a cancellation
 * plus a booking. Holds and calendar-synced rows write nothing. Written only
 * through lib/booking/events.ts.
 */
export const appointmentEvents = pgTable(
  "appointment_events",
  {
    id: uuid("id").$defaultFn(createUuidV7).primaryKey(),
    teamId: uuid("team_id")
      .notNull()
      .references(() => teams.id, { onDelete: "cascade" }),
    appointmentId: uuid("appointment_id")
      .notNull()
      .references(() => appointments.id, { onDelete: "cascade" }),
    calendarId: uuid("calendar_id")
      .notNull()
      .references(() => appointmentCalendars.id, { onDelete: "cascade" }),
    eventType: text("event_type").$type<AppointmentEventType>().notNull(),
    actorType: text("actor_type").$type<AppointmentEventActor>().notNull(),
    /** user_profile.id, for actor_type = 'agent'. Null on backfilled rows. */
    actorUserId: uuid("actor_user_id"),
    /** api_keys.id, for actor_type = 'api'. */
    apiKeyId: uuid("api_key_id"),
    previousAppointmentId: uuid("previous_appointment_id"),
    occurredAt: timestamp("occurred_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    index("appointment_events_team_occurred_idx").on(
      table.teamId,
      table.occurredAt,
    ),
    index("appointment_events_appointment_idx").on(table.appointmentId),
  ],
);
