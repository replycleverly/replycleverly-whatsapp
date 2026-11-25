-- WhatsApp — customer-driven GetGabs onboarding (`getgabs_self_serve`).
--
-- The business signs up with GetGabs from the dashboard, completes Meta's
-- WhatsApp signup in a new tab, and we store the account's API key in Vault and
-- register the webhook (lib/channels/getgabs/self-serve.ts). The result is an
-- ordinary channel_connections row (auth_provider 'manual', provider 'getgabs'),
-- which the chat worker already serves, so no other table changes.
--
-- This migration only widens integration_providers_auth_mode_check so the new
-- mode can be assigned (the next migration then replaces that CHECK with a
-- lookup table). It deliberately does NOT switch the WhatsApp card: that is a
-- one-line UPDATE to run once the flow is verified on staging:
--
--   UPDATE public.integration_providers
--   SET auth_mode = 'getgabs_self_serve', updated_at = now()
--   WHERE key = 'whatsapp';
--
-- Reverting is the same UPDATE back to 'contact_support'. There is no env flag:
-- the row's auth_mode is the only switch.
--
-- Idempotent.

ALTER TABLE public.integration_providers
  DROP CONSTRAINT IF EXISTS integration_providers_auth_mode_check;
ALTER TABLE public.integration_providers
  ADD CONSTRAINT integration_providers_auth_mode_check
  CHECK (auth_mode IN ('manual', 'nango', 'dualhook', 'getgabs', 'getgabs_self_serve', 'meta_embedded', 'telegram_business', 'contact_support'));

COMMENT ON COLUMN public.integration_providers.auth_mode IS
  'How a connection is established for this provider: manual (hand-entered), '
  'nango (hosted OAuth), dualhook (one-click onboarding), getgabs (embedded '
  'WhatsApp onboarding — no channel_connections row), getgabs_self_serve '
  '(customer signs up with GetGabs, we store its API key and register the '
  'webhook), meta_embedded (our own Meta Embedded Signup app), '
  'telegram_business, contact_support.';
