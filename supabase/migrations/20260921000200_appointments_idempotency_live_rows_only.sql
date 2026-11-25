-- appointments: the idempotency key only dedupes LIVE rows.
--
-- `appointments_idempotency_unique (team_id, idempotency_key)` was a plain
-- unique constraint, with no status predicate — unlike `appointments_no_overlap`,
-- which skips cancelled rows. The key is derived from the calendar (or the
-- conversation) plus the exact start instant, so once ANY row for a slot was
-- cancelled — a visitor released the hold, the sweeper expired it, the
-- receptionist cancelled a booking — that key stayed taken and the slot could
-- never be booked again by the same scope: the availability read said it was
-- free, the overlap constraint agreed, and the insert failed on 23505.
--
-- Found by an end-to-end run on 2026-09-21: hold 1:00 PM via chat, release it,
-- try to book 1:00 PM from the Booking page → "We couldn't save that
-- appointment". The row that blocked it was a cancelled hold.
--
-- The fix keeps the guarantee the key exists for — one retrying confirmation
-- writes one appointment, not two — but only among rows that are still
-- standing. A cancelled row is history and must not reserve anything.
--
-- DEPLOY ORDERING: independent of code. Nothing reads the constraint by name;
-- lib/booking/slot.ts recognises the violation by SQLSTATE (23505), which a
-- partial unique index raises identically.
--
-- Idempotent: the constraint drop is IF EXISTS and the index is IF NOT EXISTS.
-- No CONCURRENTLY — the table is new and small; this runs inside the CLI's
-- transaction like every other migration here.

alter table public.appointments
  drop constraint if exists appointments_idempotency_unique;

create unique index if not exists appointments_idempotency_live_unique
  on public.appointments (team_id, idempotency_key)
  where status in ('hold', 'confirmed');

comment on index public.appointments_idempotency_live_unique is
  'One live (hold/confirmed) appointment per (team, idempotency_key). Cancelled, completed and no_show rows are excluded so a slot whose earlier hold or booking was cancelled can be booked again; the key exists to collapse a retried confirmation, not to reserve a time forever.';
