-- Integrations: API keys, outbound webhooks, external API connections.
-- Idempotent. Mirror of lib/db/integrations-schema.ts.

CREATE TABLE IF NOT EXISTS api_keys (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id      uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  -- Owning business. Keys are team-scoped: a key authenticates as its team.
  team_id     uuid NOT NULL REFERENCES public.teams(id) ON DELETE CASCADE,
  name        text NOT NULL,
  prefix      text NOT NULL,
  last_four   text NOT NULL,
  key_hash    text NOT NULL UNIQUE,
  scope       text NOT NULL DEFAULT 'read',
  created_by  uuid,
  last_used_at timestamptz,
  revoked_at  timestamptz,
  metadata    jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_api_keys_org  ON api_keys (org_id);
CREATE INDEX IF NOT EXISTS idx_api_keys_team ON api_keys (team_id);
CREATE INDEX IF NOT EXISTS idx_api_keys_hash ON api_keys (key_hash);

CREATE TABLE IF NOT EXISTS webhooks (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id          uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  -- Owning business. Webhooks are team-scoped: each team gets only its events.
  team_id         uuid NOT NULL REFERENCES public.teams(id) ON DELETE CASCADE,
  url             text NOT NULL,
  -- Last four chars of this endpoint's signing secret (display only). The full
  -- secret lives in Supabase Vault under 'webhook_<team_id>_<webhook_id>'.
  secret          text NOT NULL,
  events          text NOT NULL DEFAULT '',
  is_active       boolean NOT NULL DEFAULT true,
  last_status     integer,
  last_delivery_at timestamptz,
  metadata        jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_by      uuid,
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz
);
CREATE INDEX IF NOT EXISTS idx_webhooks_org  ON webhooks (org_id);
CREATE INDEX IF NOT EXISTS idx_webhooks_team ON webhooks (team_id);

CREATE TABLE IF NOT EXISTS external_api_connections (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id      uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  -- Owning business. Connections are team-scoped so one team can wire up an
  -- API another team in the same org never sees; org_id stays as the billing
  -- anchor + Vault secret namespace.
  team_id     uuid NOT NULL REFERENCES public.teams(id) ON DELETE CASCADE,
  name        text NOT NULL,
  base_url    text NOT NULL,
  auth_type   text NOT NULL DEFAULT 'NONE',
  -- Last four chars of the credential (display only). The full value lives
  -- in Supabase Vault under the name 'external_api_<org_id>_<connection_id>'.
  auth_value  text,
  auth_header text,
  description text,
  is_active   boolean NOT NULL DEFAULT true,
  metadata    jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_by  uuid,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz
);
CREATE INDEX IF NOT EXISTS idx_ext_api_org  ON external_api_connections (org_id);
CREATE INDEX IF NOT EXISTS idx_ext_api_team ON external_api_connections (team_id);
