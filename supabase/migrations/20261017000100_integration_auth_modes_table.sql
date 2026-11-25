-- integration_auth_modes — the list of auth modes as data.
--
-- integration_providers.auth_mode was guarded by a CHECK constraint that every
-- new mode had to widen, and the admin app kept its own hardcoded copy of the
-- list (which drifted). The list now lives in a lookup table that
-- integration_providers.auth_mode references, so the admin app reads its
-- dropdown and validation from here. A new mode is still a code change in the
-- dashboard (each one needs its own connect flow), but registering it is one
-- INSERT here instead of a constraint rewrite plus edits in two repos.
--
-- The app no longer reads deployment env flags to decide whether a mode is
-- offered (NEXT_PUBLIC_DUALHOOK_ENABLED / NEXT_PUBLIC_GETGABS_ENABLED are gone).
-- A provider's own auth_mode is the only switch.
--
-- `is_selectable` hides a mode from the admin's "add provider" dropdown without
-- removing it, so providers already on it keep working.
--
-- Deploy ordering: dashboard first, then the admin app that reads this table.
-- Idempotent.

CREATE TABLE IF NOT EXISTS public.integration_auth_modes (
  key text PRIMARY KEY,
  label text NOT NULL,
  description text,
  sort_order integer NOT NULL DEFAULT 0,
  is_selectable boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.integration_auth_modes ENABLE ROW LEVEL SECURITY;

COMMENT ON TABLE public.integration_auth_modes IS
  'Allowed values of integration_providers.auth_mode. Each mode is backed by code '
  'in the dashboard (lib/channels/catalog.ts CHANNEL_AUTH_MODES); this table makes '
  'the list readable by the admin app and registers new modes with one INSERT.';

INSERT INTO public.integration_auth_modes (key, label, description, sort_order) VALUES
  ('manual', 'Manual', 'The business pastes credentials from the provider''s own dashboard.', 10),
  ('nango', 'Hosted OAuth (Nango)', 'Sign in through the provider; tokens are acquired and refreshed automatically.', 20),
  ('dualhook', 'Dualhook', 'One-click WhatsApp onboarding through Dualhook.', 30),
  ('getgabs', 'GetGabs (embedded)', 'GetGabs holds the WABA; its onboarding page is embedded. No channel connection row.', 40),
  ('getgabs_self_serve', 'GetGabs (self-serve)', 'The customer signs up with GetGabs and completes Meta signup in a new tab; we store the API key and register the webhook.', 50),
  ('meta_embedded', 'Meta Embedded Signup', 'Our own Meta Embedded Signup app.', 60),
  ('telegram_business', 'Telegram Business', 'Telegram Business account connection.', 70),
  ('contact_support', 'Contact support', 'The customer requests setup and our team connects it from the admin app.', 80)
ON CONFLICT (key) DO NOTHING;

-- Any value already on a provider row but missing above would make the foreign
-- key fail; register it (label = key) so the migration cannot break on it.
INSERT INTO public.integration_auth_modes (key, label)
SELECT DISTINCT auth_mode, auth_mode
FROM public.integration_providers
WHERE auth_mode IS NOT NULL
ON CONFLICT (key) DO NOTHING;

ALTER TABLE public.integration_providers
  DROP CONSTRAINT IF EXISTS integration_providers_auth_mode_check;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'integration_providers_auth_mode_fkey'
  ) THEN
    ALTER TABLE public.integration_providers
      ADD CONSTRAINT integration_providers_auth_mode_fkey
      FOREIGN KEY (auth_mode) REFERENCES public.integration_auth_modes (key)
      ON UPDATE CASCADE ON DELETE RESTRICT;
  END IF;
END $$;

COMMENT ON COLUMN public.integration_providers.auth_mode IS
  'How a connection is established for this provider; references integration_auth_modes.key.';
