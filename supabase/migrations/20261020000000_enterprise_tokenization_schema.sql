-- Enterprise data tokenization: schema groundwork (no behaviour change).
--
-- Customer personal data lives in a vault the CLIENT hosts; ReplyCleverly only
-- stores an opaque token per contact and calls the vault over HTTPS. This
-- migration adds the three places that need to know about it:
--
--   1. teams.tokenization_config  per-business vault settings. NULL = off.
--                                 Holds the vault URL, auth mode, enabled
--                                 entity types and failure behaviour, plus
--                                 `secretId`, the id of the credential in
--                                 Supabase Vault (vault.secrets). The secret
--                                 itself is never stored in this column.
--                                 Written by the admin panel only.
--   2. contacts.identity_token    the vault token for a tokenized contact. The
--                                 plaintext columns (name, email, phone,
--                                 external_user_id) stay NULL for those teams.
--   3. vault_audit_log            one row per vault call: tokens only, never a
--                                 resolved value. Timestamps are UTC.
--
-- Tokenization is on for a business only when BOTH hold: the plan grants
-- `data_tokenization_enabled`, and teams.tokenization_config.enabled is true.
--
-- Deploy ordering: apply BEFORE the dashboard build that reads the column.

-- 1. Per-business config ------------------------------------------------------
ALTER TABLE public.teams
  ADD COLUMN IF NOT EXISTS tokenization_config jsonb;

ALTER TABLE public.teams
  DROP CONSTRAINT IF EXISTS teams_tokenization_config_is_object;
ALTER TABLE public.teams
  ADD CONSTRAINT teams_tokenization_config_is_object
  CHECK (tokenization_config IS NULL OR jsonb_typeof(tokenization_config) = 'object');

COMMENT ON COLUMN public.teams.tokenization_config IS
  'Enterprise data tokenization settings (NULL = off): { enabled, baseUrl (https), authMode, secretId (vault.secrets id), timeoutMs, entities, failureMode }. Admin panel writes it; the dashboard and worker only read it. Never holds the credential itself.';

-- 2. Token on the contact -----------------------------------------------------
ALTER TABLE public.contacts
  ADD COLUMN IF NOT EXISTS identity_token text;

CREATE UNIQUE INDEX IF NOT EXISTS uq_contacts_team_identity_token
  ON public.contacts (team_id, identity_token)
  WHERE identity_token IS NOT NULL AND is_deleted = false;

COMMENT ON COLUMN public.contacts.identity_token IS
  'Opaque vault token for a tokenized contact. When set, name/email/phone/external_user_id must be NULL: the personal data is held by the client vault.';

-- 3. Vault call audit log -----------------------------------------------------
-- team_id deliberately has no foreign key: the log is evidence and must outlive
-- the team row. created_at is timestamptz, i.e. an absolute UTC instant; exports
-- and the auditor view render it in UTC.
CREATE TABLE IF NOT EXISTS public.vault_audit_log (
  id          uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  created_at  timestamptz NOT NULL DEFAULT now(),
  team_id     uuid        NOT NULL,
  token       text,
  channel     text,
  operation   text        NOT NULL
    CONSTRAINT vault_audit_log_operation_check
    CHECK (operation IN ('lookup', 'create', 'resolve', 'update', 'delete')),
  outcome     text        NOT NULL
    CONSTRAINT vault_audit_log_outcome_check
    CHECK (outcome IN ('success', 'not_found', 'rate_limited', 'error', 'timeout', 'circuit_open')),
  http_status smallint,
  latency_ms  integer
);

CREATE INDEX IF NOT EXISTS idx_vault_audit_log_team_created
  ON public.vault_audit_log (team_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_vault_audit_log_team_token
  ON public.vault_audit_log (team_id, token)
  WHERE token IS NOT NULL;

-- Written by the worker and read by the dashboard through the service role /
-- direct connection; tenants never query it from a browser.
ALTER TABLE public.vault_audit_log ENABLE ROW LEVEL SECURITY;

COMMENT ON TABLE public.vault_audit_log IS
  'One row per call to a tenant identity vault. Tokens only: never a resolved name, phone, email or address. Timestamps are UTC.';

-- 4. Plan permission label ----------------------------------------------------
UPDATE public.plan_permissions
SET label = 'Data Tokenization',
    description = 'Keep customer personal data in a client-hosted identity vault; ReplyCleverly stores only tokens.',
    updated_at = now()
WHERE permission_code = 'data_tokenization_enabled'
  AND label IS NULL;
