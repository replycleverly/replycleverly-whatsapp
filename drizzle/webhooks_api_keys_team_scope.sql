-- Move API keys and webhooks from org-level to team-level ownership.
--
-- Both authenticate/deliver in a team context: an API key now acts as its team
-- (public API operates within it), and a webhook receives only its team's
-- events. Each gets a `team_id`; `org_id` is kept as the billing anchor. The
-- webhook Vault secret namespace also moves to the team —
-- `webhook_<team_id>_<webhook_id>`.
--
-- Not yet in production, so there is no data to preserve: any pre-existing
-- (dev/staging) rows are cleared rather than backfilled (their now-orphaned
-- org-keyed webhook Vault secrets are dev-only and harmless). Idempotent.

DELETE FROM public.api_keys;
DELETE FROM public.webhooks;

ALTER TABLE public.api_keys
  ADD COLUMN IF NOT EXISTS team_id uuid NOT NULL
  REFERENCES public.teams(id) ON DELETE CASCADE;

ALTER TABLE public.webhooks
  ADD COLUMN IF NOT EXISTS team_id uuid NOT NULL
  REFERENCES public.teams(id) ON DELETE CASCADE;

CREATE INDEX IF NOT EXISTS idx_api_keys_team ON public.api_keys (team_id);
CREATE INDEX IF NOT EXISTS idx_webhooks_team ON public.webhooks (team_id);

-- Re-key the webhook delivery-context RPC (used by the queue consumer Worker)
-- to the team-scoped Vault name. Replaces the org-keyed definition from
-- drizzle/webhook_delivery_context_fn.sql.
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
    'teamId', w.team_id,
    'secret', s.decrypted_secret
  )
  FROM public.webhooks w
  LEFT JOIN vault.decrypted_secrets s
    ON s.name = 'webhook_' || w.team_id::text || '_' || w.id::text
  WHERE w.id = p_webhook_id
$$;

REVOKE ALL ON FUNCTION public.webhook_delivery_context(uuid)
  FROM public, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.webhook_delivery_context(uuid)
  TO service_role;
