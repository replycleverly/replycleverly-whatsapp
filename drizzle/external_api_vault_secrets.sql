-- Move external API connection credentials into Supabase Vault, one secret
-- per connection under the unique name 'external_api_<org_id>_<connection_id>'.
-- The auth_value column keeps only the last four characters for display.
-- Also adds the service-role-only RPC the AI caller (or a Worker) uses to
-- resolve a connection's credential — the vault schema is never exposed
-- through the API. Idempotent.

DO $$
DECLARE
  c record;
BEGIN
  -- Legacy rows hold the full plaintext credential (longer than the 4-char
  -- mask). Vault it, then mask the row.
  FOR c IN
    SELECT id, org_id, auth_value
    FROM public.external_api_connections
    WHERE auth_value IS NOT NULL AND length(auth_value) > 4
  LOOP
    IF NOT EXISTS (
      SELECT 1 FROM vault.secrets
      WHERE name = 'external_api_' || c.org_id::text || '_' || c.id::text
    ) THEN
      PERFORM vault.create_secret(
        c.auth_value,
        'external_api_' || c.org_id::text || '_' || c.id::text,
        'External API credential for connection ' || c.id::text
      );
    END IF;
    UPDATE public.external_api_connections
      SET auth_value = right(auth_value, 4)
      WHERE id = c.id;
  END LOOP;
END $$;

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
    'orgId', c.org_id,
    'authValue', s.decrypted_secret
  )
  FROM public.external_api_connections c
  LEFT JOIN vault.decrypted_secrets s
    ON s.name = 'external_api_' || c.org_id::text || '_' || c.id::text
  WHERE c.id = p_connection_id
$$;

REVOKE ALL ON FUNCTION public.external_api_connection_context(uuid)
  FROM public, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.external_api_connection_context(uuid)
  TO service_role;
