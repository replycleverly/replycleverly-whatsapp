-- messages.booking_kind + messages.appointment_id
--
-- Chat booking puts structured data on a message: the slots the AI offered, the
-- hold it took, the booking it confirmed. The variable-shape part of that (the
-- slot list) belongs in `metadata` jsonb, but finding these messages at all
-- should not mean probing jsonb on every row of a table that grows with every
-- message ever sent.
--
-- So the DISCRIMINATOR is promoted to a real column, and indexed partially —
-- the same shape as `rating` + idx_messages_rated, for the same reason: booking
-- messages are a tiny minority, so an index over just them is small and the
-- lookup never touches the rest.
--
-- TWO columns, because they answer different questions and neither covers the
-- other:
--
--   booking_kind    what KIND of booking message this is. Present from the very
--                   first one — a slot OFFER exists before any appointment
--                   does, so appointment_id is still null at that point. This
--                   is the column that answers "is this message part of a
--                   booking flow", which is the actual detection case.
--
--   appointment_id  WHICH appointment it belongs to, once one exists. This is
--                   the audit trail: given a booking, show the conversation
--                   that produced it — what the AI offered, what the customer
--                   chose, what was confirmed. When a patient says "I was told
--                   a different time", this is where the answer lives.
--
-- ON DELETE SET NULL, deliberately NOT cascade. appointments already cascade
-- from calendars and resources; if a cascade ever reaches an appointment, the
-- customer's MESSAGES must survive it. Deleting somebody's conversation because
-- a booking record went away would be a much worse bug than a dangling link,
-- and message history is not ours to discard.
--
-- DEPLOY ORDERING: after 20260920000000_booking_foundation.sql, which creates
-- public.appointments — the FK below needs it. Safe to land before the code
-- that writes these columns: both are nullable, so every existing row is
-- already correct and nothing reads them until that build ships.
--
-- Cheap on a large table: adding a NULLABLE column with no default is a
-- catalogue change in Postgres, not a rewrite, so this does not lock `messages`
-- while it copies rows.
--
-- Idempotent, and safe on a database that already has these objects.

alter table public.messages
  add column if not exists booking_kind text;

alter table public.messages
  add column if not exists appointment_id uuid;

-- The FK is added separately and guarded: `add column if not exists` cannot
-- carry a REFERENCES clause idempotently on a re-run.
do $$
begin
  if not exists (
    select 1 from pg_constraint where conname = 'messages_appointment_id_fkey'
  ) then
    alter table public.messages
      add constraint messages_appointment_id_fkey
      foreign key (appointment_id)
      references public.appointments(id)
      on delete set null;
  end if;
end $$;

-- text + CHECK rather than a Postgres enum, for the same reason
-- appointments.status is: this list will grow ('reminder_sent', 'rescheduled'),
-- and an enum value can never be dropped — approval_status still carries a
-- retired SUSPENDED_BY_ADMIN label in three mirrors because of that.
do $$
begin
  if not exists (
    select 1 from pg_constraint where conname = 'messages_booking_kind_valid'
  ) then
    alter table public.messages
      add constraint messages_booking_kind_valid
      check (
        booking_kind is null
        or booking_kind in (
          'slot_offer',      -- the AI listed times; no appointment exists yet
          'hold_taken',      -- the customer picked one; a hold now exists
          'booking_confirmed',
          'booking_cancelled',
          'booking_failed'   -- refused or errored; the turn escalated
        )
      );
  end if;
end $$;

comment on column public.messages.booking_kind is
  'Discriminator for booking-related messages: slot_offer | hold_taken | booking_confirmed | booking_cancelled | booking_failed. NULL for ordinary messages, which is almost all of them. Promoted out of metadata so detecting these does not mean probing jsonb across the whole table; the slot payload itself stays in metadata, where its variable shape belongs.';

comment on column public.messages.appointment_id is
  'The appointment this message concerns, once one exists. NULL on a slot_offer, because the offer precedes any appointment. Gives the audit trail from a booking back to the conversation that produced it — what was offered, what was chosen, what was confirmed. ON DELETE SET NULL: a customer''s messages outlive the booking record.';

-- Partial indexes, mirroring idx_messages_rated: booking messages are a small
-- minority, so indexing only them keeps these cheap to maintain on a table with
-- a very high insert rate.
create index if not exists idx_messages_booking_kind
  on public.messages (conversation_id, created_at)
  where booking_kind is not null;

create index if not exists idx_messages_appointment
  on public.messages (appointment_id, created_at)
  where appointment_id is not null;
