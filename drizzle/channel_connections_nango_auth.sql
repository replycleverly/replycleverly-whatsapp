-- Nango Auth-only migration for chat channels. Adds the link between a
-- channel_connections row and the Nango connection that owns its OAuth
-- credentials. The provider token itself STILL lives in Supabase Vault under
-- `channel_<team_id>_<connection_id>` (same scheme as before) — Nango only
-- acquires and refreshes it, and a server step / the /api/nango/webhook
-- receiver mirrors the current token into Vault. The chat worker is unchanged
-- and never talks to Nango.
--
--   auth_provider            'manual' (token entered by hand, the default and
--                            the only value existing rows get) | 'nango'.
--   nango_connection_id      Nango's connection id — the join key the refresh
--                            webhook uses to find the row to re-mirror.
--   nango_provider_config_key  Nango integration key the connection belongs to
--                            (e.g. 'instagram' / 'facebook'), needed to fetch
--                            the connection back from Nango.
--
-- Idempotent. Nullable/defaulted so existing manual connections are untouched.

ALTER TABLE public.channel_connections
  ADD COLUMN IF NOT EXISTS auth_provider text NOT NULL DEFAULT 'manual',
  ADD COLUMN IF NOT EXISTS nango_connection_id text,
  ADD COLUMN IF NOT EXISTS nango_provider_config_key text;

ALTER TABLE public.channel_connections
  DROP CONSTRAINT IF EXISTS channel_connections_auth_provider_check;
ALTER TABLE public.channel_connections
  ADD CONSTRAINT channel_connections_auth_provider_check
  CHECK (auth_provider IN ('manual', 'nango'));

-- The refresh webhook looks rows up by nango_connection_id. NOT unique: one
-- Meta OAuth login (one Nango connection) can back several Pages / IG accounts,
-- i.e. several rows (each with its own external_id). Partial so the many manual
-- rows (NULL) are exempt.
CREATE INDEX IF NOT EXISTS idx_channel_connections_nango_connection
  ON public.channel_connections (nango_connection_id)
  WHERE nango_connection_id IS NOT NULL;

COMMENT ON COLUMN public.channel_connections.auth_provider IS
  'How the provider token was obtained: manual (hand-entered) or nango (OAuth '
  'via Nango). Nango only refreshes the token — it is still stored in and read '
  'from Supabase Vault; the chat worker never calls Nango.';
COMMENT ON COLUMN public.channel_connections.nango_connection_id IS
  'Nango connection id — join key used by /api/nango/webhook to re-mirror a '
  'refreshed token into Vault. NULL for manual connections.';
COMMENT ON COLUMN public.channel_connections.nango_provider_config_key IS
  'Nango integration key the connection belongs to (e.g. instagram, facebook).';
