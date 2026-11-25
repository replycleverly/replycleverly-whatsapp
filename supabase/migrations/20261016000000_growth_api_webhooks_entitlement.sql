-- Growth gets API Integration + Webhook Integration.
--
-- The pricing page lists both from Growth upward, but plan_permissions_assignment
-- only granted `api_integrations_enabled` and `webhooks_enabled` to scale and
-- enterprise, so Growth resolved to false (the permission default). Webhooks are
-- now plan-gated in the dashboard, which would have locked Growth customers out
-- of a feature they pay for.
--
-- plan_permissions_assignment has no unique key on (plan_id, permission_code),
-- so ON CONFLICT cannot dedupe: insert only when no row exists, and turn on a
-- row that does exist but is inactive or not 'true'.
--
-- Deploy ordering: apply BEFORE (or together with) the dashboard build that
-- gates webhooks behind `webhooks_enabled`; otherwise Growth orgs briefly lose
-- webhook access.

INSERT INTO public.plan_permissions_assignment
  (id, plan_id, permission_code, is_active, limit_value)
SELECT gen_random_uuid(), 'growth', c.code, true, 'true'
FROM (VALUES ('api_integrations_enabled'), ('webhooks_enabled')) AS c(code)
WHERE NOT EXISTS (
  SELECT 1
  FROM public.plan_permissions_assignment a
  WHERE a.plan_id = 'growth' AND a.permission_code = c.code
);

UPDATE public.plan_permissions_assignment
SET is_active = true, limit_value = 'true', updated_at = now()
WHERE plan_id = 'growth'
  AND permission_code IN ('api_integrations_enabled', 'webhooks_enabled')
  AND (is_active IS DISTINCT FROM true OR limit_value IS DISTINCT FROM 'true');
