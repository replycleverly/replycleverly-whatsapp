-- WhatsApp — customers no longer connect it themselves.
--
-- Adds the 'contact_support' auth mode (the customer sees a "request setup"
-- card instead of a connect form) and points the WhatsApp catalog row at it.
-- Reverting is the same UPDATE with 'manual'.
--
-- Deploy ordering: land AFTER the dashboard that renders the 'contact_support'
-- card and AFTER 20261007000100_whatsapp_provider_boundary.sql. Older dashboard
-- code does not know the mode and would fall back to the manual form.
--
-- Non-clobbering: only a row still on the previous modes is switched, so a
-- re-run never overrides what an operator has since set.

ALTER TABLE public.integration_providers
  DROP CONSTRAINT IF EXISTS integration_providers_auth_mode_check;
ALTER TABLE public.integration_providers
  ADD CONSTRAINT integration_providers_auth_mode_check
  CHECK (auth_mode IN ('manual', 'nango', 'dualhook', 'getgabs', 'meta_embedded', 'telegram_business', 'contact_support'));

COMMENT ON COLUMN public.integration_providers.auth_mode IS
  'How a connection is established for this provider: manual (hand-entered), '
  'nango (hosted OAuth), dualhook (one-click onboarding), getgabs (retired embedded '
  'WhatsApp onboarding), meta_embedded (our own Meta Embedded Signup app), '
  'telegram_business (link our shared Telegram bot through Telegram Business), '
  'contact_support (staff set the connection up from the admin app on request).';

UPDATE public.integration_providers
SET auth_mode = 'contact_support',
    updated_at = now()
WHERE key = 'whatsapp'
  AND auth_mode IN ('manual', 'getgabs', 'dualhook');
