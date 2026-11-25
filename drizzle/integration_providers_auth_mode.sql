-- Make the connect/auth mechanism data-driven. Until now "which channel uses
-- Nango OAuth" lived in TWO hardcoded maps that had to be kept in sync by hand:
--   * lib/channels/nango.ts   nangoProviderConfigKey()  — server authority
--   * lib/channels/catalog.ts CHANNEL_OAUTH             — client-side UI gate
-- Adding a channel to one but not the other produced either a "Connect with X"
-- button that failed server-side, or a working backend with no UI entry point.
-- Both now read these columns instead.
--
--   auth_mode    how a connection for this provider is established:
--                  manual        — hand-entered credentials (the default)
--                  nango         — hosted OAuth via Nango (IG/FB today)
--                  dualhook      — one-click onboarding via Dualhook (WhatsApp)
--                  meta_embedded — our own Meta Embedded Signup app (future)
--                Mirrors channel_connections.auth_provider, which records what
--                a given ROW actually used; this column is the catalog default
--                offered in the connect dialog.
--
--   auth_config  mechanism-specific settings, all optional:
--                  providerConfigKey — Nango integration key. SERVER-ONLY: it is
--                    read in lib/channels/nango.ts and never sent to the client.
--                    Env (NANGO_PROVIDER_CONFIG_<CHANNEL>) still wins, so
--                    per-deployment keys keep working; this is just the default.
--                  buttonLabel, targetNoun — client-safe OAuth dialog copy
--                    ("Connect with Instagram" / "Instagram account").
--
-- Idempotent. Defaults mean every existing row stays 'manual' until backfilled.

ALTER TABLE public.integration_providers
  ADD COLUMN IF NOT EXISTS auth_mode text NOT NULL DEFAULT 'manual',
  ADD COLUMN IF NOT EXISTS auth_config jsonb NOT NULL DEFAULT '{}'::jsonb;

-- Fold anything unexpected back to a safe default before constraining.
UPDATE public.integration_providers
SET auth_mode = 'manual'
WHERE auth_mode NOT IN ('manual', 'nango', 'dualhook', 'meta_embedded');

ALTER TABLE public.integration_providers
  DROP CONSTRAINT IF EXISTS integration_providers_auth_mode_check;
ALTER TABLE public.integration_providers
  ADD CONSTRAINT integration_providers_auth_mode_check
  CHECK (auth_mode IN ('manual', 'nango', 'dualhook', 'meta_embedded'));

-- Backfill the two hardcoded maps this replaces. Values match CHANNEL_OAUTH and
-- nangoProviderConfigKey() exactly, so behaviour is unchanged at cutover.
UPDATE public.integration_providers
SET auth_mode = 'nango',
    auth_config = jsonb_build_object(
      'providerConfigKey', 'instagram',
      'buttonLabel', 'Connect with Instagram',
      'targetNoun', 'Instagram account')
WHERE key = 'instagram';

UPDATE public.integration_providers
SET auth_mode = 'nango',
    auth_config = jsonb_build_object(
      'providerConfigKey', 'facebook',
      'buttonLabel', 'Connect with Facebook',
      'targetNoun', 'Facebook Page')
WHERE key = 'facebook';

-- WhatsApp offers the one-click Dualhook flow. The app still requires
-- NEXT_PUBLIC_DUALHOOK_ENABLED=true to show it and isDualhookConfigured()
-- server-side to run it; with either off the card falls back to the manual
-- form, exactly as before.
UPDATE public.integration_providers
SET auth_mode = 'dualhook'
WHERE key = 'whatsapp';

-- Lookup by mechanism ("every OAuth provider") stays cheap as the catalog grows.
CREATE INDEX IF NOT EXISTS idx_integration_providers_auth_mode
  ON public.integration_providers (auth_mode)
  WHERE auth_mode <> 'manual';

COMMENT ON COLUMN public.integration_providers.auth_mode IS
  'How a connection is established for this provider: manual (hand-entered), '
  'nango (hosted OAuth), dualhook (one-click onboarding), meta_embedded (our '
  'own Meta Embedded Signup app). Replaces the hardcoded CHANNEL_OAUTH map.';
COMMENT ON COLUMN public.integration_providers.auth_config IS
  'Mechanism-specific settings. providerConfigKey (Nango integration key) is '
  'SERVER-ONLY and never sent to the client; env NANGO_PROVIDER_CONFIG_<CHANNEL> '
  'overrides it. buttonLabel / targetNoun are client-safe dialog copy.';
