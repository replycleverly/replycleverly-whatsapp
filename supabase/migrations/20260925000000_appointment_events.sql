-- appointment_events — one row per booking action, for the Booking reports.
--
-- WHY A TABLE
-- A business wants to know how many bookings, cancellations and reschedules
-- were made, by whom, per day / week / month / year. `appointments` cannot say:
--   * a reschedule is written as "cancel the old row + insert a new one" (see
--     rescheduleAppointment / rescheduleCustomerAppointment), so a move looks
--     like one cancellation plus one fresh booking, with nothing linking them;
--   * no row records WHICH teammate acted — booked_by is only ai / agent / api,
--     and a cancellation keeps no actor at all;
--   * status is current state, not history: a booking made on Monday and
--     cancelled on Friday is one row that no longer says "booked on Monday".
-- So each action is appended here, in the same transaction as the mutation.
--
--   event_type  booked       — a booking became a confirmed promise
--               cancelled    — a confirmed booking was called off
--               rescheduled  — a confirmed booking was moved to another time;
--                              appointment_id is the NEW row and
--                              previous_appointment_id the one it replaced.
--                              The old row's cancellation is part of the move
--                              and is NOT also logged as 'cancelled'.
--   actor_type  ai     — the AI assistant, on a customer's say-so in chat
--               agent  — a teammate in the dashboard (actor_user_id says who)
--               api    — an external system through /api/v1 (api_key_id says which)
--
-- Holds are not bookings: a hold that lapses or is released writes nothing.
-- Calendar-synced rows (origin = 'provider_sync') are not bookings either.
--
-- WHO WRITES IT
-- lib/booking/events.ts (recordAppointmentEvent), from lib/booking/actions.ts
-- and lib/booking/intake.ts. The insert runs in a SAVEPOINT and its failure is
-- swallowed: a report row is never worth failing a customer's booking.
--
-- WHO READS IT
-- The dashboard's Reports → Bookings page (lib/reports/booking-activity.ts).
--
-- BACKFILL (best effort, below)
-- Rebuilt from existing appointments. No historical row recorded WHICH
-- teammate acted, so backfilled 'agent' events carry actor_user_id = NULL and
-- the report shows them as an unattributed teammate. Reschedules are
-- recovered by pairing each row cancelled as 'Rescheduled…' with the row
-- written for the same calendar and patient in the same moment.
--
-- DEPLOY ORDERING: this lands BEFORE the dashboard build that writes to it.
-- The writer swallows insert errors, so an early deploy loses report rows
-- rather than breaking bookings. The backfill guards on existing events, so it
-- is safe on a database the new build has already written to.
--
-- Idempotent throughout.

create table if not exists public.appointment_events (
  id                      uuid primary key default public.uuid_generate_v7(),
  team_id                 uuid not null references public.teams(id) on delete cascade,
  appointment_id          uuid not null references public.appointments(id) on delete cascade,
  calendar_id             uuid not null references public.appointment_calendars(id) on delete cascade,
  event_type              text not null,
  actor_type              text not null,
  -- user_profile.id of the teammate, for actor_type = 'agent'. SET NULL on
  -- delete: removing a member must not erase what was booked.
  actor_user_id           uuid references public.user_profile(id) on delete set null,
  api_key_id              uuid references public.api_keys(id) on delete set null,
  previous_appointment_id uuid references public.appointments(id) on delete set null,
  occurred_at             timestamptz not null default now(),
  created_at              timestamptz not null default now(),
  -- text + CHECK, not an enum, for the same reason as appointments.status.
  constraint appointment_events_type_valid
    check (event_type in ('booked', 'cancelled', 'rescheduled')),
  constraint appointment_events_actor_valid
    check (actor_type in ('ai', 'agent', 'api'))
);

comment on table public.appointment_events is
  'Append-only log of booking actions (booked / cancelled / rescheduled) with who acted and when. Feeds the Booking reports. A reschedule is ONE rescheduled event on the new appointment (previous_appointment_id = the replaced row), never a cancel plus a booking. Holds and calendar-synced rows write nothing.';

create index if not exists appointment_events_team_occurred_idx
  on public.appointment_events (team_id, occurred_at);

create index if not exists appointment_events_appointment_idx
  on public.appointment_events (appointment_id);

-- ---------- Backfill ---------------------------------------------------------

-- 1. Bookings. A row was once confirmed if it still is (or ran its course), or
--    if it was cancelled carrying a patient name — a chat hold has no name
--    until it is confirmed. Rows written BY a reschedule are not new bookings.
insert into public.appointment_events
  (team_id, appointment_id, calendar_id, event_type, actor_type, api_key_id, occurred_at)
select
  a.team_id, a.id, a.calendar_id, 'booked',
  case a.booked_by when 'ai' then 'ai' when 'agent' then 'agent' else 'api' end,
  a.api_key_id,
  a.created_at
from public.appointments a
where a.origin = 'replycleverly'
  and (
    a.status in ('confirmed', 'completed', 'no_show')
    or (
      a.status = 'cancelled'
      and a.patient_name is not null
      and coalesce(a.cancellation_reason, '') not in ('Hold expired', 'Released')
    )
  )
  and not exists (
    select 1 from public.appointments o
    where o.team_id = a.team_id
      and o.calendar_id = a.calendar_id
      and o.id <> a.id
      and o.status = 'cancelled'
      and o.cancellation_reason ilike 'Rescheduled%'
      and o.patient_name is not distinct from a.patient_name
      and o.cancelled_at between a.created_at - interval '5 minutes'
                             and a.created_at + interval '5 minutes'
  )
  and not exists (
    select 1 from public.appointment_events e
    where e.appointment_id = a.id
      and e.event_type in ('booked', 'rescheduled')
  );

-- 2. Reschedules. Each row cancelled as 'Rescheduled…' is paired with the row
--    written for the same calendar and patient closest to that moment.
insert into public.appointment_events
  (team_id, appointment_id, calendar_id, event_type, actor_type,
   previous_appointment_id, occurred_at)
select
  n.team_id, n.id, n.calendar_id, 'rescheduled',
  case o.cancellation_reason
    when 'Rescheduled' then 'agent'
    when 'Rescheduled through the API' then 'api'
    else 'ai'
  end,
  o.id,
  o.cancelled_at
from public.appointments o
join lateral (
  select c.id, c.team_id, c.calendar_id
  from public.appointments c
  where c.team_id = o.team_id
    and c.calendar_id = o.calendar_id
    and c.id <> o.id
    and c.patient_name is not distinct from o.patient_name
    and c.created_at between o.cancelled_at - interval '5 minutes'
                         and o.cancelled_at + interval '5 minutes'
  order by abs(extract(epoch from (c.created_at - o.cancelled_at)))
  limit 1
) n on true
where o.origin = 'replycleverly'
  and o.status = 'cancelled'
  and o.cancelled_at is not null
  and o.cancellation_reason ilike 'Rescheduled%'
  and not exists (
    select 1 from public.appointment_events e
    where e.previous_appointment_id = o.id
  );

-- 3. Cancellations. Only rows that had been confirmed (see 1), and not the old
--    half of a reschedule.
insert into public.appointment_events
  (team_id, appointment_id, calendar_id, event_type, actor_type, occurred_at)
select
  a.team_id, a.id, a.calendar_id, 'cancelled',
  case a.cancellation_reason
    when 'Cancelled by the customer in chat' then 'ai'
    when 'Cancelled through the API' then 'api'
    else 'agent'
  end,
  a.cancelled_at
from public.appointments a
where a.origin = 'replycleverly'
  and a.status = 'cancelled'
  and a.cancelled_at is not null
  and a.patient_name is not null
  and coalesce(a.cancellation_reason, '') not in ('Hold expired', 'Released')
  and coalesce(a.cancellation_reason, '') not ilike 'Rescheduled%'
  and not exists (
    select 1 from public.appointment_events e
    where e.appointment_id = a.id
      and e.event_type = 'cancelled'
  );
