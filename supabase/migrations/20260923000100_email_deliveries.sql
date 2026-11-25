-- email_deliveries — one row per email a business's SMTP was asked to send.
--
-- WHY A TABLE
-- Every email the product sends on a business's behalf goes out through that
-- business's OWN SMTP (lib/email/send.ts → sendTeamEmail), from its own domain.
-- Until now the outcome was logged to the console and dropped: an owner whose
-- SMTP password expired had no way to see that a week of ticket alerts, CSAT
-- requests and booking notices never left. The few "sent at" flags on
-- tickets.metadata cover single idempotency guards, not a history.
--
-- WHO WRITES IT
-- sendTeamEmail records every call it receives — the single choke point, so a
-- new email kind is logged without a new writer. Booking notifications
-- (lib/booking/notify.ts) also record a 'not_sent' row when there is nobody to
-- send to, since that never reaches sendTeamEmail.
--
-- WHO READS IT
--   * the dashboard's Bookings page: whether the owner was emailed about each
--     chat booking (by appointment_id)
--   * the separate admin app: success / failure / not-sent rates and charts
--
-- status:
--   sent     — the business's SMTP server accepted the message
--   failed   — SMTP was configured and the send was attempted, but it errored
--              (auth, connection, rejected recipient…); `error` says why
--   not_sent — never attempted: SMTP not configured/disabled, or no recipient
--
-- DEPLOY ORDERING: this lands BEFORE the dashboard build that writes to it.
-- The writer swallows insert errors (a log row is never worth failing an
-- email), so an early deploy loses rows rather than breaking sends.

CREATE TABLE IF NOT EXISTS public.email_deliveries (
  id uuid PRIMARY KEY DEFAULT public.uuid_generate_v7(),
  team_id uuid NOT NULL
    REFERENCES public.teams (id) ON DELETE CASCADE,
  kind text NOT NULL,
  status text NOT NULL,
  recipient text,
  subject text,
  error text,
  ticket_id uuid REFERENCES public.tickets (id) ON DELETE SET NULL,
  conversation_id uuid REFERENCES public.conversations (id) ON DELETE SET NULL,
  -- No FK: an appointment row can be cancelled and re-created by a reschedule,
  -- and the log must survive whatever happens to it.
  appointment_id uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT email_deliveries_status_check
    CHECK (status IN ('sent', 'failed', 'not_sent'))
);

COMMENT ON TABLE public.email_deliveries IS
  'One row per email a business''s SMTP was asked to send, with the outcome. Written by sendTeamEmail (lib/email/send.ts); read by the dashboard Bookings page and the admin app.';
COMMENT ON COLUMN public.email_deliveries.kind IS
  'What the email was: ticket_alert, ticket_created, ticket_closed, csat_request, no_response, escalation_alert, smtp_test, booking_confirmed, booking_rescheduled, booking_cancelled, other. Free text so a new kind needs no migration; the list lives in lib/email/deliveries.ts.';
COMMENT ON COLUMN public.email_deliveries.status IS
  'sent = SMTP accepted it; failed = attempted and errored (see error); not_sent = never attempted (SMTP not configured/disabled, or no recipient).';

-- Per-business lookups, newest first (and the admin app's per-business view).
CREATE INDEX IF NOT EXISTS idx_email_deliveries_team_created
  ON public.email_deliveries (team_id, created_at DESC);
-- The Bookings page: each booking's notification email.
CREATE INDEX IF NOT EXISTS idx_email_deliveries_appointment
  ON public.email_deliveries (appointment_id)
  WHERE appointment_id IS NOT NULL;
-- Platform-wide rates in the admin app, bucketed by day.
CREATE INDEX IF NOT EXISTS idx_email_deliveries_created
  ON public.email_deliveries (created_at);

-- Match the baseline tables: RLS on, no policies. Default privileges GRANT ALL
-- on new tables to anon/authenticated, so without this the table would be
-- readable through PostgREST with the publishable key. The dashboard (direct
-- Postgres) and the admin app bypass RLS.
ALTER TABLE public.email_deliveries ENABLE ROW LEVEL SECURITY;
