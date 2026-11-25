-- appointment_resources: soft delete (is_deleted + deleted_at)
--
-- WHY
-- Removing a bookable person was a hard DELETE, and every child FK is ON DELETE
-- CASCADE: appointment_resources -> appointment_calendars -> {availability
-- rules, exceptions, appointments}. So one click destroyed the person, their
-- schedule, their working hours AND every appointment ever made with them,
-- including completed history a clinic has to be able to look back at. Nothing
-- was recoverable short of a database restore.
--
-- Note the asymmetry this fixes: appointments.contact_id and conversation_id
-- are ON DELETE SET NULL, so deleting a CONTACT keeps the appointment and just
-- forgets who it pointed at. Deleting a RESOURCE erased the appointment itself.
-- That was never a deliberate choice.
--
-- SEMANTICS — two independent flags, deliberately not one status column:
--
--   is_active  = false  TEMPORARY. "not taking bookings right now" — on leave,
--                       between rotations. Set from a toggle in the roster,
--                       flipped back just as easily. The person stays visible
--                       and their existing appointments stay honoured.
--   is_deleted = true   PERMANENT-ish. "gone from this business." Hidden from
--                       every screen and every query. The rows survive, so the
--                       history is still there and a mistake is recoverable by
--                       clearing the flag.
--
-- They answer different questions and a single enum would force the UI to
-- conflate "back next week" with "no longer works here".
--
-- BOOKING RULE: a person is bookable only when is_deleted = false AND
-- is_active = true (plus an active calendar with working hours). Enforced in
-- lib/booking/eligibility.ts and re-checked in every mutation, per CLAUDE.md —
-- the roster toggle is the affordance, not the rule.
--
-- deleted_at is the audit trail: when it happened, kept alongside the flag
-- rather than inferred from it. The CHECK keeps the two honest — a row claiming
-- to be deleted always carries its timestamp.
--
-- DEPLOY ORDERING: lands BEFORE the build that reads it. Both columns have
-- defaults that describe every existing row correctly (nothing is deleted
-- today), so applying it early changes no behaviour.
--
-- Idempotent, and safe on a database that already has these objects.

alter table public.appointment_resources
  add column if not exists is_deleted boolean not null default false;

alter table public.appointment_resources
  add column if not exists deleted_at timestamptz;

comment on column public.appointment_resources.is_deleted is
  'Soft delete. true = removed from this business: hidden from every screen and excluded from every query (is_deleted = false is imposed at the data layer, not per caller). The row and its calendar, hours and appointments survive, so history is intact and the removal is reversible. Distinct from is_active, which is the temporary "not taking bookings right now" switch.';

comment on column public.appointment_resources.deleted_at is
  'When is_deleted was set. Kept as its own column rather than inferred, so the removal has an audit trail; the appointment_resources_deleted_at_consistent CHECK keeps it in step with the flag.';

comment on column public.appointment_resources.is_active is
  'Temporary availability switch: false = not taking new bookings right now (leave, between rotations), existing appointments still honoured and the person stays visible. A person is bookable only when is_deleted = false AND is_active = true.';

-- A row that claims to be deleted must say when. Guarded so re-running is safe.
do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'appointment_resources_deleted_at_consistent'
  ) then
    alter table public.appointment_resources
      add constraint appointment_resources_deleted_at_consistent
      check (is_deleted = false or deleted_at is not null);
  end if;
end $$;

-- Every listing filters is_deleted = false, so the live roster is the hot path
-- and gets a partial index rather than one covering rows nothing ever reads.
create index if not exists appointment_resources_live_idx
  on public.appointment_resources (team_id, is_active)
  where is_deleted = false;
