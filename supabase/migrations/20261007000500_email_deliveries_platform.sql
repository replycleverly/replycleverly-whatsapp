-- email_deliveries.platform — which ReplyCleverly application sent the email.
--
--   dashboard — the customer app (and its workers). Every row written so far,
--               hence the default. The dashboard's own readers see only these.
--   admin     — the internal admin console, for mail it sends itself.
--
-- Also adds the 'cloudflare_email' provider: staff notifications sent by the
-- rc-email-sender worker through the Cloudflare Email Service binding (e.g. the
-- WhatsApp onboarding request notice).
--
-- Deploy ordering: this lands BEFORE the dashboard build that writes
-- `platform` / provider 'cloudflare_email'. Existing writers (including
-- rc-widget-websocket) omit the column and get the default.

ALTER TABLE public.email_deliveries
  ADD COLUMN IF NOT EXISTS platform text NOT NULL DEFAULT 'dashboard';

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'email_deliveries_platform_check'
      AND conrelid = 'public.email_deliveries'::regclass
  ) THEN
    ALTER TABLE public.email_deliveries
      ADD CONSTRAINT email_deliveries_platform_check
      CHECK (platform IN ('dashboard', 'admin'));
  END IF;
END $$;

ALTER TABLE public.email_deliveries
  DROP CONSTRAINT IF EXISTS email_deliveries_provider_check;
ALTER TABLE public.email_deliveries
  ADD CONSTRAINT email_deliveries_provider_check
  CHECK (provider IN ('team_smtp', 'resend', 'web3forms', 'cloudflare_email'));

COMMENT ON COLUMN public.email_deliveries.platform IS
  'Which application sent the email: dashboard (customer app + workers, the default) or admin (the internal admin console).';
COMMENT ON COLUMN public.email_deliveries.provider IS
  'Transport: team_smtp = the business''s own SMTP; resend / web3forms = ReplyCleverly''s platform senders; cloudflare_email = staff notifications via the rc-email-sender worker.';
