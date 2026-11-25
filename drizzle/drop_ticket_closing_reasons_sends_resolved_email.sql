-- The per-reason "email customer on close" flag is being removed: closing a
-- ticket no longer auto-sends the "Ticket Resolved" email based on the chosen
-- closing reason. An agent can still pick an email template explicitly at
-- close time. Drop the now-unused column.
--
-- Idempotent — safe to run more than once.

ALTER TABLE public.ticket_closing_reasons
  DROP COLUMN IF EXISTS sends_resolved_email;
