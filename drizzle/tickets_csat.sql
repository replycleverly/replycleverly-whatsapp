-- Ticket CSAT — post-resolution satisfaction for tickets, delivered by email
-- (2026-07-28).
--
-- Separate from the conversation CSAT (which asks in-chat on conversation
-- resolve and stores on the conversations row's own csat_* columns — see
-- drizzle/conversations_csat_columns.sql). Ticket CSAT:
--   * config lives in its OWN column teams.ticket_config
--       { "csat": { "enabled": bool, "emailSubject": str, "emailBody": str } }
--   * fires once, the first time a ticket becomes RESOLVED or CLOSED
--   * is emailed to the customer with five tokenized 1–5 rating buttons that
--     link to the public capture route app/csat/[ticketId]
--   * status + rating are tracked on the ticket row (columns below)
--
-- No trigger here: the send is app-driven (lib/tickets/csat.ts, called from the
-- resolve/close actions) because it needs SMTP + email rendering. These columns
-- are the durable state that keeps it idempotent (one email per ticket) and
-- feeds the CSAT report.

-- ── Config column on teams ──────────────────────────────────────────────────
ALTER TABLE public.teams
  ADD COLUMN IF NOT EXISTS ticket_config jsonb;

-- ── CSAT status columns on tickets ──────────────────────────────────────────
-- csat_status: NULL (never asked) | 'pending' (email sent) | 'rated' | 'skipped'
ALTER TABLE public.tickets
  ADD COLUMN IF NOT EXISTS csat_status       text,
  ADD COLUMN IF NOT EXISTS csat_rating       smallint,
  ADD COLUMN IF NOT EXISTS csat_token        uuid,
  ADD COLUMN IF NOT EXISTS csat_requested_at timestamptz,
  ADD COLUMN IF NOT EXISTS csat_rated_at     timestamptz;

-- Ratings are always 1–5 when present.
ALTER TABLE public.tickets
  DROP CONSTRAINT IF EXISTS tickets_csat_rating_range;
ALTER TABLE public.tickets
  ADD CONSTRAINT tickets_csat_rating_range
  CHECK (csat_rating IS NULL OR (csat_rating BETWEEN 1 AND 5));

-- The capture route looks a ticket up by id + token; keep that lookup cheap and
-- support "still awaiting a rating" scans without touching rated/never-asked rows.
CREATE INDEX IF NOT EXISTS idx_tickets_csat_pending
  ON public.tickets (team_id)
  WHERE csat_status = 'pending';
