-- Move webhook HMAC signing secrets into Supabase Vault. One secret per org,
-- named 'webhook_<org_id>' (unique — resolved by name from the org id at
-- delivery/verification time). The webhooks.secret column keeps only the last
-- four characters for display. Requires the supabase_vault extension
-- (pre-installed on Supabase projects). Idempotent.

CREATE EXTENSION IF NOT EXISTS supabase_vault;

DO $$
DECLARE
  o record;
BEGIN
  -- Legacy rows hold the full per-row secret (longer than the 4-char mask).
  -- Promote the newest one per org to the org-level vault secret, then mask
  -- every row. Orgs whose rows are already masked are left untouched.
  FOR o IN
    SELECT DISTINCT ON (org_id) org_id, secret
    FROM public.webhooks
    WHERE length(secret) > 4
    ORDER BY org_id, created_at DESC
  LOOP
    IF NOT EXISTS (
      SELECT 1 FROM vault.secrets WHERE name = 'webhook_' || o.org_id::text
    ) THEN
      PERFORM vault.create_secret(
        o.secret,
        'webhook_' || o.org_id::text,
        'Webhook HMAC signing secret for org ' || o.org_id::text
      );
    END IF;
  END LOOP;

  UPDATE public.webhooks
    SET secret = right(secret, 4)
    WHERE length(secret) > 4;
END $$;
