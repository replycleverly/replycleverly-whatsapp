-- Booking foundation — bookable resources, their calendars, and appointments.
--
-- WHAT THIS IS
-- The structured half of the appointment-booking feature: WHO can be booked
-- (appointment_resources), WHERE their schedule lives (appointment_calendars),
-- WHEN they generally work (appointment_availability_rules, minus
-- appointment_exceptions), and WHAT has actually been booked (appointments).
--
-- Availability itself is NEVER stored. A free slot is computed at the moment of
-- asking, as rules − exceptions − existing appointments, or fetched live from a
-- connected provider. Storing "Sep 21 at 15:00 is free" is storing a fact that
-- is wrong the instant somebody books it, and the AI would state it to a
-- customer with total confidence. Only commitments are rows here.
--
-- Knowledge base material is deliberately NOT the source of these rows. A
-- doctors list uploaded as a FILE is chunked by the extraction pipeline, is live
-- at approval_status = APPROVED before Cloud Run has even read it, and gets new
-- row ids on every re-ingestion — none of which an appointment can hang a
-- foreign key on. KB answers questions; this schema takes commitments. The
-- dashboard may PRE-FILL a resource row from an uploaded list, but a human
-- confirms it before it becomes bookable.
--
-- DEPLOY ORDERING
-- This lands BEFORE the build that reads it — every table is new and nothing
-- queries it until that build ships. teams.is_booking_enabled defaults to FALSE
-- because a business with no doctors and no calendar has nothing to book; the
-- switch is turned ON once setup is done, which is the opposite direction from
-- is_kb_upload_enabled (that one protects an existing capability, this one opens
-- a new one).
--
-- Idempotent throughout, and safe on a database that already has these objects.

-- ---------- Extension --------------------------------------------------------
-- btree_gist lets a GiST exclusion constraint mix an equality column
-- (calendar_id) with a range column (slot). Without it the no-overlap
-- constraint below cannot be created. Not part of the production baseline, so
-- it is created here.
create extension if not exists "btree_gist" with schema "extensions";

-- ---------- Per-business gate ------------------------------------------------
alter table public.teams
  add column if not exists is_booking_enabled boolean not null default false;

comment on column public.teams.is_booking_enabled is
  'Per-business gate on appointment booking. When false the AI never offers slots and every booking mutation is refused for this business; existing appointments stay visible and manageable. Defaults to false — booking is opt-in, enabled once the business has at least one active resource with a calendar. Platform-wide equivalent: app_config key booking.enabled. BOTH must be true to take a booking (lib/booking/eligibility.ts).';

-- ---------- Platform-wide kill switch ---------------------------------------
-- Seeded at its current value so an operator can find it. ON CONFLICT DO
-- NOTHING, never DO UPDATE: re-running this must not resurrect `true` over a
-- deliberate `false`.
insert into public.app_config (key, value, description)
values (
  'booking.enabled',
  'true'::jsonb,
  'Platform-wide switch for appointment booking. Set to false to stop every business from taking new bookings at once — use when a calendar provider is degraded and confirmations would be written against stale availability. Existing appointments stay readable and cancellable. Per-business equivalent: teams.is_booking_enabled.'
)
on conflict (key) do nothing;

-- ---------- Permission slugs -------------------------------------------------
-- Scope BOTH, like live_agent.*: a branch manager manages their own branch's
-- doctors, and the team-resolution layer keeps them there.
insert into public.permission_slugs
  (slug, category, label, description, allowed_scope, is_active, sort_order)
values
  ('appointment.view', 'Booking', 'View Booking',
   'Open the Booking screens and see appointments for the selected business.',
   'BOTH', true, 107),
  ('appointment.manage', 'Booking', 'Manage Booking',
   'Create, reschedule and cancel appointments, and manage bookable resources, calendars and availability.',
   'BOTH', true, 108)
on conflict (slug) do nothing;

insert into public.permission_slug_hierarchy
  (parent_permission_slug, child_permission_slug, is_active)
values ('appointment.manage', 'appointment.view', true)
on conflict do nothing;

-- ---------- Resources --------------------------------------------------------
-- The bookable entity: one row per doctor. `specialty` is a real column rather
-- than prose in a knowledge document, which is what makes "do you have an ENT?"
-- a query with a definite answer instead of a retrieval guess.
create table if not exists public.appointment_resources (
  id            uuid primary key default public.uuid_generate_v7(),
  team_id       uuid not null references public.teams(id) on delete cascade,
  display_name  text not null,
  specialty     text,
  description   text,
  is_active     boolean not null default true,
  metadata      jsonb not null default '{}'::jsonb,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz,
  constraint appointment_resources_display_name_not_blank
    check (length(btrim(display_name)) > 0)
);

comment on table public.appointment_resources is
  'A bookable entity within a business — typically a doctor or practitioner. Created and confirmed by a human (optionally pre-filled from an uploaded list); never derived directly from knowledge base rows, which are chunked, asynchronously extracted and re-keyed on every re-ingestion.';

create index if not exists appointment_resources_team_active_idx
  on public.appointment_resources (team_id, is_active);

create index if not exists appointment_resources_specialty_idx
  on public.appointment_resources (team_id, lower(specialty))
  where specialty is not null;

-- ---------- Calendars --------------------------------------------------------
-- One calendar per resource — the 1-1 lives in the UNIQUE below rather than by
-- fusing the two tables, because a calendar has to exist and be queryable while
-- it holds no appointments at all (that is exactly what "when is she free?"
-- reads), and because 1-1 tends to become 1-N later. Dropping a unique index is
-- cheap; splitting a fused table that already has rows is not.
create table if not exists public.appointment_calendars (
  id                uuid primary key default public.uuid_generate_v7(),
  team_id           uuid not null references public.teams(id) on delete cascade,
  resource_id       uuid not null references public.appointment_resources(id) on delete cascade,
  timezone          text not null default 'UTC',
  -- Which system is authoritative for slots. 'internal' means the rules and
  -- exceptions in this schema are the whole truth. The provider values are
  -- accepted now so the column does not need a migration when sync ships;
  -- nothing reads them yet.
  provider          text not null default 'internal',
  external_ref      text,
  slot_minutes      integer not null default 30,
  -- Booking policy. min_lead_minutes stops "book me in 5 minutes";
  -- max_advance_days stops a booking a year out against a rota nobody has set.
  min_lead_minutes  integer not null default 120,
  max_advance_days  integer not null default 60,
  is_active         boolean not null default true,
  created_at        timestamptz not null default now(),
  updated_at        timestamptz,
  constraint appointment_calendars_resource_unique unique (resource_id),
  constraint appointment_calendars_provider_valid
    check (provider in ('internal', 'google', 'calcom', 'external_api')),
  constraint appointment_calendars_slot_minutes_valid
    check (slot_minutes between 5 and 480),
  constraint appointment_calendars_lead_valid
    check (min_lead_minutes >= 0 and min_lead_minutes <= 20160),
  constraint appointment_calendars_advance_valid
    check (max_advance_days between 1 and 730)
);

comment on column public.appointment_calendars.timezone is
  'IANA zone of the CLINIC, not the visitor. Instants are stored in timestamptz; this is what turns them back into the local wall-clock time a customer was quoted, and what "21 September evening" is resolved against.';

comment on constraint appointment_calendars_resource_unique
  on public.appointment_calendars is
  'One calendar per resource (the 1-1). Enforced as a unique index rather than by fusing the tables, so it can be relaxed to 1-N without a data migration.';

create index if not exists appointment_calendars_team_idx
  on public.appointment_calendars (team_id, is_active);

-- ---------- Recurring availability ------------------------------------------
-- "Dr. Khan works Mon-Thu 09:00-17:00". Local wall-clock times against the
-- calendar's timezone, NOT instants — a rule that survives a DST change has to
-- be expressed in the clinic's own clock.
create table if not exists public.appointment_availability_rules (
  id           uuid primary key default public.uuid_generate_v7(),
  team_id      uuid not null references public.teams(id) on delete cascade,
  calendar_id  uuid not null references public.appointment_calendars(id) on delete cascade,
  -- 0 = Sunday … 6 = Saturday, matching EXTRACT(DOW).
  weekday      smallint not null,
  start_time   time not null,
  end_time     time not null,
  is_active    boolean not null default true,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz,
  constraint appointment_availability_rules_weekday_valid
    check (weekday between 0 and 6),
  constraint appointment_availability_rules_window_valid
    check (end_time > start_time)
);

create index if not exists appointment_availability_rules_calendar_idx
  on public.appointment_availability_rules (calendar_id, weekday)
  where is_active;

-- ---------- Exceptions -------------------------------------------------------
-- Leave, public holidays, one-off blocks. Subtracted from the rules above.
-- Stored as instants because an exception is a specific span of real time.
create table if not exists public.appointment_exceptions (
  id           uuid primary key default public.uuid_generate_v7(),
  team_id      uuid not null references public.teams(id) on delete cascade,
  calendar_id  uuid not null references public.appointment_calendars(id) on delete cascade,
  period       tstzrange not null,
  reason       text,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz,
  constraint appointment_exceptions_period_not_empty
    check (not isempty(period))
);

create index if not exists appointment_exceptions_calendar_period_idx
  on public.appointment_exceptions using gist (calendar_id, period);

-- ---------- Appointments -----------------------------------------------------
create table if not exists public.appointments (
  id               uuid primary key default public.uuid_generate_v7(),
  team_id          uuid not null references public.teams(id) on delete cascade,
  calendar_id      uuid not null references public.appointment_calendars(id) on delete cascade,

  -- How this booking reaches the rest of the product. Both nullable: a
  -- receptionist booking over the phone has neither.
  contact_id       uuid references public.contacts(id) on delete set null,
  conversation_id  uuid references public.conversations(id) on delete set null,

  -- Three independent axes, deliberately not fused into one "source" column:
  --   booked_by — WHO decided (accountability, and the metric that tells an
  --               owner whether to trust the AI yet)
  --   origin    — WHERE the row came from: something we created, or something
  --               we learned about by reading a connected calendar. A synced
  --               row blocks time but is not a booking: no patient, no
  --               reminders, no confirmation email, read-only in the dashboard.
  --   provider  — lives on the calendar: WHICH system owns the slots.
  booked_by        text not null default 'agent',
  origin           text not null default 'replycleverly',

  slot             tstzrange not null,
  status           text not null default 'hold',
  hold_expires_at  timestamptz,

  -- Snapshotted on purpose rather than always joined through contacts: an
  -- appointment records what was agreed at the time. A patient correcting their
  -- phone number next month must not rewrite what the clinic was told today.
  patient_name     text,
  patient_email    extensions.citext,
  patient_phone    text,
  notes            text,

  external_event_id text,
  -- Derived from (conversation_id, slot). Stops one retrying conversation
  -- becoming two appointments.
  idempotency_key  text not null,

  cancelled_at     timestamptz,
  cancellation_reason text,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz,

  constraint appointments_idempotency_unique unique (team_id, idempotency_key),
  constraint appointments_external_event_unique unique (calendar_id, external_event_id),
  constraint appointments_slot_not_empty check (not isempty(slot)),
  -- text + CHECK, NOT a Postgres enum. A booking status is certain to grow
  -- ('rescheduled', 'checked_in'), and an enum value can never be dropped —
  -- approval_status still carries a retired SUSPENDED_BY_ADMIN label in three
  -- mirrors for exactly that reason. A CHECK is one ALTER to revise.
  constraint appointments_status_valid
    check (status in ('hold', 'confirmed', 'cancelled', 'no_show', 'completed')),
  constraint appointments_booked_by_valid
    check (booked_by in ('ai', 'agent', 'customer')),
  constraint appointments_origin_valid
    check (origin in ('replycleverly', 'provider_sync')),
  -- A hold without an expiry never releases its slot.
  constraint appointments_hold_has_expiry
    check (status <> 'hold' or hold_expires_at is not null)
);

comment on column public.appointments.origin is
  'replycleverly = this system created the booking. provider_sync = mirrored from a connected calendar (the doctor''s own entries, walk-ins typed in by reception, personal blocks). Synced rows occupy time so the AI cannot double-book over them, but they are not bookings: they get no reminders, no confirmation email, no patient record, and are read-only here. Without this distinction a sync turns "Dentist — personal" into a patient appointment and sends somebody a reminder for it.';

comment on column public.appointments.status is
  'hold = slot reserved while the customer is confirming (expires via hold_expires_at); confirmed = a promise has been made to a patient; cancelled / no_show / completed are terminal. Only hold and confirmed occupy the slot.';

comment on column public.appointments.idempotency_key is
  'Per-team dedupe key derived from (conversation_id, slot). A conversation that retries its confirmation must not produce two appointments.';

-- The real defence against double-booking, and the reason btree_gist is needed.
-- Application-level check-then-insert loses the race between two visitors
-- converging on the same slot; this cannot. Cancelled / no-show / completed rows
-- are excluded so a freed slot is instantly rebookable, and synced rows ARE
-- included so provider-side events block time.
do $$
begin
  if not exists (
    select 1 from pg_constraint where conname = 'appointments_no_overlap'
  ) then
    alter table public.appointments
      add constraint appointments_no_overlap
      exclude using gist (
        calendar_id with =,
        slot with &&
      ) where (status in ('hold', 'confirmed'));
  end if;
end $$;

create index if not exists appointments_team_slot_idx
  on public.appointments (team_id, lower(slot));

create index if not exists appointments_calendar_slot_idx
  on public.appointments (calendar_id, lower(slot));

create index if not exists appointments_contact_idx
  on public.appointments (contact_id)
  where contact_id is not null;

create index if not exists appointments_conversation_idx
  on public.appointments (conversation_id)
  where conversation_id is not null;

-- Drives the Needs Attention view: holds that are about to lapse.
create index if not exists appointments_hold_expiry_idx
  on public.appointments (hold_expires_at)
  where status = 'hold';

-- ---------- updated_at triggers ---------------------------------------------
create or replace trigger appointment_resources_set_updated_at
  before update on public.appointment_resources
  for each row execute function public.set_updated_at();

create or replace trigger appointment_calendars_set_updated_at
  before update on public.appointment_calendars
  for each row execute function public.set_updated_at();

create or replace trigger appointment_availability_rules_set_updated_at
  before update on public.appointment_availability_rules
  for each row execute function public.set_updated_at();

create or replace trigger appointment_exceptions_set_updated_at
  before update on public.appointment_exceptions
  for each row execute function public.set_updated_at();

create or replace trigger appointments_set_updated_at
  before update on public.appointments
  for each row execute function public.set_updated_at();
