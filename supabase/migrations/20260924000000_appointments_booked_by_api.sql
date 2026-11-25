-- Records that a booking came through the public Booking API, and which key.
--
--   booked_by = 'api'  — a new value: an external system (the business's
--                        website, a clinic system) made the booking through
--                        POST /api/v1/bookings. Until now those rows were
--                        written as 'customer', which read as "the customer
--                        booked it themselves" and said nothing about the
--                        integration.
--   api_key_id         — the key that made it, so a business with more than
--                        one integration can tell them apart. Nullable: every
--                        other path (chat, dashboard) has no key. ON DELETE SET
--                        NULL: deleting a key must not touch its bookings.
--
-- 'customer' stays allowed. Nothing in the new build writes it, but a build
-- still running during the deploy window may, and the CHECK must not fail it.
--
-- Backfill: rows already written as 'customer' become 'api'. Only the Booking
-- API (bookAppointment in lib/booking/intake.ts) ever wrote 'customer' — chat
-- writes 'ai', the dashboard 'agent' — so this relabels exactly the API rows.
-- Their api_key_id stays NULL: which key made them was never recorded.
--
-- DEPLOY ORDERING: this lands BEFORE the dashboard build that writes 'api' and
-- api_key_id. Writing 'api' against the old CHECK is a 23514 and the API
-- booking fails. Old builds are unaffected by the new column and value.
--
-- Idempotent: IF NOT EXISTS on the column and FK, the CHECK is dropped and
-- recreated, and the backfill is a no-op on a second run.

alter table public.appointments
  add column if not exists api_key_id uuid;

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'appointments_api_key_id_fkey'
      and conrelid = 'public.appointments'::regclass
  ) then
    alter table public.appointments
      add constraint appointments_api_key_id_fkey
      foreign key (api_key_id) references public.api_keys(id) on delete set null;
  end if;
end
$$;

alter table public.appointments
  drop constraint if exists appointments_booked_by_valid;
alter table public.appointments
  add constraint appointments_booked_by_valid
  check (booked_by in ('ai', 'agent', 'customer', 'api'));

update public.appointments
  set booked_by = 'api'
  where booked_by = 'customer';
