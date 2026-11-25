-- Move external API connections from org-level to team-level ownership.
--
-- External API connections are the live-data APIs the AI calls while serving a
-- specific business's customers, and the AI runs per team — so a connection
-- belongs to ONE team, not the whole account.
--
-- `org_id` is deliberately KEPT as the billing anchor. `team_id` is the new
-- ownership/scoping key the app filters on, and the Vault secret namespace also
-- moves to it — `external_api_<team_id>_<connection_id>` — matching the
-- channel_/review_ secret naming.
--
-- Not yet in production, so there is no data to preserve: any pre-existing
-- (dev/staging) rows are cleared rather than backfilled (their now-orphaned
-- org-keyed Vault secrets are dev-only and harmless). Idempotent.

DELETE FROM public.external_api_connections;

ALTER TABLE public.external_api_connections
  ADD COLUMN IF NOT EXISTS team_id uuid NOT NULL
  REFERENCES public.teams(id) ON DELETE CASCADE;

CREATE INDEX IF NOT EXISTS idx_ext_api_team
  ON public.external_api_connections (team_id);

-- Re-key the credential-resolver RPC to the team-scoped Vault name. Replaces
-- the org-keyed definition from drizzle/external_api_vault_secrets.sql.
CREATE OR REPLACE FUNCTION public.external_api_connection_context(
  p_connection_id uuid
)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT jsonb_build_object(
    'baseUrl', c.base_url,
    'authType', c.auth_type,
    'authHeader', c.auth_header,
    'isActive', c.is_active,
    'teamId', c.team_id,
    'authValue', s.decrypted_secret
  )
  FROM public.external_api_connections c
  LEFT JOIN vault.decrypted_secrets s
    ON s.name = 'external_api_' || c.team_id::text || '_' || c.id::text
  WHERE c.id = p_connection_id
$$;

REVOKE ALL ON FUNCTION public.external_api_connection_context(uuid)
  FROM public, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.external_api_connection_context(uuid)
  TO service_role;
