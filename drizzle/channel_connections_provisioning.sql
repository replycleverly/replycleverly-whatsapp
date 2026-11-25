-- WhatsApp provisioning-backend migration for chat channels. Extends the
-- auth_provider split so a WhatsApp connection can be onboarded and
-- token-managed by a third party (Dualhook) now, and by our own Meta app
-- (Embedded Signup) later — WITHOUT changing the transport identity the chat
-- worker reads. The provider token STILL lives in Supabase Vault under
-- `channel_<team_id>_<connection_id>`; the row keeps only the masked map. See
-- lib/channels/DUALHOOK-PLAN.md (§0 transport-vs-provisioning) and
-- DUALHOOK-IMPLEMENTATION.md (Phase A).
--
--   auth_provider       adds 'dualhook' (onboarded + token-managed by Dualhook)
--                       and 'meta_embedded' (our own Tech-Provider app) to the
--                       existing 'manual' | 'nango'. The eventual migration is
--                       simply rows flipping 'dualhook' -> 'meta_embedded' in
--                       place — same external_id, same waba_id, same history.
--   waba_id             the tenant's WhatsApp Business Account id. MIGRATION-
--                       INVARIANT: it is the anchor proving "same customer, new
--                       app". One WABA can back several phone numbers = several
--                       rows (mirrors the Nango one-login-many-pages case).
--   provisioning_ref    the connection's id inside the provisioning system
--                       (Dualhook connectionId) — join key for lifecycle
--                       webhooks and reveal-secrets. NULL for manual/meta_embedded.
--   token_expires_at    drives the token-refresh sweep. Dualhook / short-lived
--                       tokens set it; the long-lived Tech-Provider system-user
--                       token leaves it NULL (never expires).
--
-- Idempotent. Nullable/defaulted so every existing row is untouched.

ALTER TABLE public.channel_connections
  ADD COLUMN IF NOT EXISTS waba_id text,
  ADD COLUMN IF NOT EXISTS provisioning_ref text,
  ADD COLUMN IF NOT EXISTS token_expires_at timestamptz;

-- Widen the CHECK from ('manual','nango') to include the two new backends.
ALTER TABLE public.channel_connections
  DROP CONSTRAINT IF EXISTS channel_connections_auth_provider_check;
ALTER TABLE public.channel_connections
  ADD CONSTRAINT channel_connections_auth_provider_check
  CHECK (auth_provider IN ('manual', 'nango', 'dualhook', 'meta_embedded'));

-- WABA lookups (migration + "all numbers under this WABA"). NOT unique: one WABA
-- backs several phone-number rows. Partial so manual/legacy rows (NULL) are exempt.
CREATE INDEX IF NOT EXISTS idx_channel_connections_waba
  ON public.channel_connections (waba_id)
  WHERE waba_id IS NOT NULL;

-- Lifecycle-webhook / reveal-secrets lookups by the provisioning system's id.
CREATE INDEX IF NOT EXISTS idx_channel_connections_provisioning_ref
  ON public.channel_connections (provisioning_ref)
  WHERE provisioning_ref IS NOT NULL;

COMMENT ON COLUMN public.channel_connections.auth_provider IS
  'How the provider token was obtained / who manages it: manual (hand-entered), '
  'nango (IG/FB OAuth via Nango), dualhook (WhatsApp onboarded + token-managed by '
  'Dualhook), meta_embedded (WhatsApp via our own Meta Embedded Signup app). The '
  'real token always lives in Supabase Vault; the chat worker reads only Vault.';
COMMENT ON COLUMN public.channel_connections.waba_id IS
  'WhatsApp Business Account id. Migration-invariant anchor: dualhook -> '
  'meta_embedded keeps the same waba_id and external_id (phone_number_id).';
COMMENT ON COLUMN public.channel_connections.provisioning_ref IS
  'Connection id inside the provisioning system (e.g. Dualhook connectionId) — '
  'join key for lifecycle webhooks and reveal-secrets. NULL for manual/meta_embedded.';
COMMENT ON COLUMN public.channel_connections.token_expires_at IS
  'When the Vault-stored access token expires, if it does. Drives the refresh '
  'sweep for dualhook rows; NULL for long-lived tokens (manual/meta_embedded).';
