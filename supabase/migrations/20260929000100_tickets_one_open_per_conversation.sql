-- A conversation has at most ONE open ticket at a time, whoever raised it (the AI,
-- the queue watchdog, an agent by hand).
--
-- Until now that was only a check-then-insert in application code, and it only
-- looked at AI-raised sources. QA showed it failing: an agent's Release re-queued
-- a chat, the watchdog found nobody available and filed TKT-01025 next to the
-- still-open TKT-01024 for the same conversation. The database is now the
-- guarantee; the chat worker and the dashboard reuse the existing ticket (or
-- refuse with a message) so they normally never reach the index.
--
-- "Open" = status OPEN or PENDING and not soft-deleted. RESOLVED / CLOSED tickets
-- do not count, so a later request after the team closes one opens a fresh ticket.
-- Tickets with no conversation (reviews, help-center) are outside the rule.
--
-- Existing violations must go first or the index cannot be built. For every
-- conversation holding several open tickets the OLDEST is kept and the newer
-- ones are CLOSED with a reason pointing at it (the tickets trigger writes the
-- "closed" timeline event from metadata.closingReason). Nothing is deleted.
--
-- Deploy ordering: none required. The application code already reuses the open
-- ticket without the index, and treats an index conflict as "reuse the winner".

with ranked as (
  select
    id,
    row_number() over w as rn,
    first_value(id) over w as keeper_id,
    coalesce(first_value(reference) over w, first_value(id::text) over w) as keeper_ref
  from public.tickets
  where conversation_id is not null
    and is_deleted = false
    and status in ('OPEN', 'PENDING')
  window w as (partition by conversation_id order by created_at, id)
)
update public.tickets t
set
  status = 'CLOSED',
  resolved_at = coalesce(t.resolved_at, now()),
  updated_at = now(),
  metadata = t.metadata || jsonb_build_object(
    'closingReason', format('Merged into %s: one open ticket per conversation', r.keeper_ref),
    'mergedIntoTicketId', r.keeper_id
  )
from ranked r
where t.id = r.id
  and r.rn > 1;

create unique index if not exists tickets_one_open_per_conversation
  on public.tickets (conversation_id)
  where conversation_id is not null
    and is_deleted = false
    and status in ('OPEN', 'PENDING');
