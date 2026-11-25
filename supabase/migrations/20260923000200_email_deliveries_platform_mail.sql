-- email_deliveries — also log the emails ReplyCleverly itself sends.
--
-- WHY
-- 20260923000100 created the log for mail that goes out over a business's OWN
-- SMTP (sendTeamEmail). Everything else the product sends was still
-- fire-and-forget, with no row anywhere:
--   * dashboard, Resend (Web3Forms fallback) — lib/support/notify.ts
--       sendAccountEmail: welcome email, billing notices and payment receipts
--       to the org owner, contact-form submissions to the support inbox
--       sendSupportNotification: Help Center tickets to the support inbox
--   * rc-widget-websocket, Resend — the "no agent was available, we raised a
--       ticket" notice to the customer (sendAgentWaitTimeoutEmail)
--
-- WHAT CHANGES
--   provider         — which transport carried it: 'team_smtp' (the business's
--                      SMTP), 'resend', 'web3forms'. Every existing row went
--                      through team SMTP, so the default backfills them, and
--                      it keeps the already-deployed writer valid unchanged.
--   organization_id  — account mail (welcome, billing) belongs to an org, not
--                      to one of its businesses.
--   team_id          — now NULLABLE: account mail has no business, and the
--                      contact form / support inbox mail has neither team nor
--                      org. Readers that group by business must handle NULL.
--
-- DEPLOY ORDERING: lands BEFORE the dashboard/worker builds that write
-- provider/organization_id or a NULL team_id. Every writer swallows insert
-- errors (a log row is never worth failing an email), so an early code deploy
-- loses rows rather than breaking sends.

ALTER TABLE public.email_deliveries
  ALTER COLUMN team_id DROP NOT NULL;

ALTER TABLE public.email_deliveries
  ADD COLUMN IF NOT EXISTS provider text NOT NULL DEFAULT 'team_smtp';

ALTER TABLE public.email_deliveries
  ADD COLUMN IF NOT EXISTS organization_id uuid
    REFERENCES public.organizations (id) ON DELETE CASCADE;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'email_deliveries_provider_check'
      AND conrelid = 'public.email_deliveries'::regclass
  ) THEN
    ALTER TABLE public.email_deliveries
      ADD CONSTRAINT email_deliveries_provider_check
      CHECK (provider IN ('team_smtp', 'resend', 'web3forms'));
  END IF;
END $$;

-- Per-org account mail, newest first.
CREATE INDEX IF NOT EXISTS idx_email_deliveries_org_created
  ON public.email_deliveries (organization_id, created_at DESC)
  WHERE organization_id IS NOT NULL;

COMMENT ON TABLE public.email_deliveries IS
  'One row per email the product sends or was asked to send, with the outcome: business mail over the team''s own SMTP (sendTeamEmail, lib/email/send.ts), platform mail over Resend/Web3Forms (lib/support/notify.ts, rc-widget-websocket). Read by the dashboard Bookings page and the admin app.';
COMMENT ON COLUMN public.email_deliveries.kind IS
  'What the email was: ticket_alert, ticket_created, ticket_closed, csat_request, no_response, escalation_alert, smtp_test, booking_confirmed, booking_rescheduled, booking_cancelled, agent_wait_timeout, welcome, billing_notice, billing_receipt, contact_form, support_ticket, other. Free text so a new kind needs no migration; the list lives in lib/email/deliveries.ts.';
COMMENT ON COLUMN public.email_deliveries.provider IS
  'Transport: team_smtp = the business''s own SMTP; resend / web3forms = ReplyCleverly''s platform senders.';
COMMENT ON COLUMN public.email_deliveries.team_id IS
  'The business the email was sent for. NULL for account mail (see organization_id) and for mail to the ReplyCleverly support inbox.';
COMMENT ON COLUMN public.email_deliveries.organization_id IS
  'Set on account-level mail (welcome, billing) that belongs to an org rather than one business.';
