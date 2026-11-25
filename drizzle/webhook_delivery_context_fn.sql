-- Per-endpoint vault secrets + delivery context RPC for the Cloudflare Queue
-- consumer Worker (workers/webhook-consumer).
--
-- 1) Vault names move from 'webhook_<org_id>' (org-level) to
--    'webhook_<org_id>_<webhook_id>' (per-endpoint): copy the org secret to
--    each of the org's webhooks, then drop the org-level entry. Existing
--    consumers keep verifying with the same secret value.
-- 2) public.webhook_delivery_context(webhook_id): SECURITY DEFINER accessor
--    joining public.webhooks with vault.decrypted_secrets so the Worker can
--    read { url, isActive, secret } over PostgREST with the service role —
--    the vault schema itself is never exposed through the API.

DO $$
DECLARE
  w record;
  org_secret text;
BEGIN
  FOR w IN SELECT id, org_id FROM public.webhooks LOOP
    SELECT decrypted_secret INTO org_secret
      FROM vault.decrypted_secrets
      WHERE name = 'webhook_' || w.org_id::text;
    IF org_secret IS NOT NULL AND NOT EXISTS (
      SELECT 1 FROM vault.secrets
      WHERE name = 'webhook_' || w.org_id::text || '_' || w.id::text
    ) THEN
      PERFORM vault.create_secret(
        org_secret,
        'webhook_' || w.org_id::text || '_' || w.id::text,
        'Webhook HMAC signing secret for webhook ' || w.id::text
      );
    END IF;
  END LOOP;

  -- Org-level names hold exactly one uuid after the prefix.
  DELETE FROM vault.secrets
    WHERE name ~ '^webhook_[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$';
END $$;

CREATE OR REPLACE FUNCTION public.webhook_delivery_context(p_webhook_id uuid)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT jsonb_build_object(
    'url', w.url,
    'isActive', w.is_active,
    'orgId', w.org_id,
    'secret', s.decrypted_secret
  )
  FROM public.webhooks w
  LEFT JOIN vault.decrypted_secrets s
    ON s.name = 'webhook_' || w.org_id::text || '_' || w.id::text
  WHERE w.id = p_webhook_id
$$;

REVOKE ALL ON FUNCTION public.webhook_delivery_context(uuid)
  FROM public, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.webhook_delivery_context(uuid)
  TO service_role;
