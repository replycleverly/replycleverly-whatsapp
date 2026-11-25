-- Review platform credentials move to Supabase Vault, one secret per
-- review_sources row under the unique name 'review_<team_id>_<source_id>'
-- (a JSON object string, same scheme as channel_<team_id>_<connection_id>
-- for chat channels and webhook_… for webhooks). The new `credentials`
-- column only ever holds a masked display map ({"apiKey": "…abcd"}).
-- Also sweeps any secret-looking keys that were previously saved into the
-- `config` jsonb into Vault, then removes them from config. Requires the
-- supabase_vault extension (pre-installed on Supabase projects). Idempotent.

CREATE EXTENSION IF NOT EXISTS supabase_vault;

ALTER TABLE public.review_sources
  ADD COLUMN IF NOT EXISTS credentials jsonb NOT NULL DEFAULT '{}'::jsonb;

DO $$
DECLARE
  r record;
  secret_keys text[] := ARRAY[
    'apiKey', 'apiSecret', 'accessToken', 'refreshToken',
    'token', 'secret', 'password', 'webhookSecret'
  ];
  found jsonb;
  masked jsonb;
BEGIN
  FOR r IN SELECT id, team_id, config FROM public.review_sources LOOP
    -- Collect secret-looking entries with non-empty string values from config.
    SELECT coalesce(jsonb_object_agg(e.key, e.value), '{}'::jsonb)
      INTO found
      FROM jsonb_each_text(r.config) AS e(key, value)
      WHERE e.key = ANY(secret_keys) AND e.value <> '';

    CONTINUE WHEN found = '{}'::jsonb;

    IF NOT EXISTS (
      SELECT 1 FROM vault.secrets
      WHERE name = 'review_' || r.team_id::text || '_' || r.id::text
    ) THEN
      PERFORM vault.create_secret(
        found::text,
        'review_' || r.team_id::text || '_' || r.id::text,
        'Review platform credentials for source ' || r.id::text
      );
    END IF;

    SELECT coalesce(
        jsonb_object_agg(e.key, to_jsonb('…' || right(e.value, 4))),
        '{}'::jsonb
      )
      INTO masked
      FROM jsonb_each_text(found) AS e(key, value);

    UPDATE public.review_sources
      SET credentials = credentials || masked,
          config = config - secret_keys
      WHERE id = r.id;
  END LOOP;
END $$;

COMMENT ON COLUMN public.review_sources.credentials IS
  'Masked display map only ({"apiKey": "…abcd"}). Real tokens live in '
  'Supabase Vault under review_<team_id>_<source_id>.';

COMMENT ON COLUMN public.review_sources.config IS
  'Non-secret channel settings (autoReply, …). Tokens are never stored here '
  '— they go to Supabase Vault; secret-looking keys are stripped on save.';
