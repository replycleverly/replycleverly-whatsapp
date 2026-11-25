-- Move chat channel provider credentials into Supabase Vault, one secret per
-- channel_connections row under the unique name
-- 'channel_<team_id>_<connection_id>' (the credentials JSON object as text).
-- The credentials column keeps only a masked display map ({"accessToken":
-- "…abcd"}). Also guarantees the audit `metadata` column used to record the
-- acting request's ipAddress / userAgent / location (city, country) on every
-- create/update (see lib/audit/metadata.ts). Requires the supabase_vault
-- extension (pre-installed on Supabase projects). Idempotent.

CREATE EXTENSION IF NOT EXISTS supabase_vault;

ALTER TABLE public.channel_connections
  ADD COLUMN IF NOT EXISTS metadata jsonb NOT NULL DEFAULT '{}'::jsonb;

DO $$
DECLARE
  c record;
BEGIN
  -- Legacy rows hold full plaintext provider tokens. Vault the credentials
  -- object, then mask every value on the row. Rows already masked (every
  -- value starts with the '…' mask prefix) are left untouched.
  FOR c IN
    SELECT id, team_id, credentials
    FROM public.channel_connections
    WHERE credentials <> '{}'::jsonb
      AND EXISTS (
        SELECT 1 FROM jsonb_each_text(credentials) AS e(k, v)
        WHERE v NOT LIKE '…%'
      )
  LOOP
    IF NOT EXISTS (
      SELECT 1 FROM vault.secrets
      WHERE name = 'channel_' || c.team_id::text || '_' || c.id::text
    ) THEN
      PERFORM vault.create_secret(
        c.credentials::text,
        'channel_' || c.team_id::text || '_' || c.id::text,
        'Chat channel credentials for connection ' || c.id::text
      );
    END IF;

    UPDATE public.channel_connections cc
      SET credentials = (
        SELECT coalesce(
          jsonb_object_agg(e.k, to_jsonb('…' || right(e.v, 4))),
          '{}'::jsonb
        )
        FROM jsonb_each_text(cc.credentials) AS e(k, v)
      )
      WHERE cc.id = c.id;
  END LOOP;
END $$;

COMMENT ON COLUMN public.channel_connections.credentials IS
  'Masked display map only ({"accessToken": "…abcd"}). Real provider tokens '
  'live in Supabase Vault under channel_<team_id>_<connection_id>.';

COMMENT ON COLUMN public.channel_connections.metadata IS
  'Audit metadata per operation: {created|updated: {ipAddress, userAgent, '
  'location: {city, country}}} — stamped by lib/audit/metadata.ts on every '
  'change to this row.';
