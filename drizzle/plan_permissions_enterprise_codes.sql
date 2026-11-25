-- ReplyCleverly — enterprise plan permission cleanup + missing codes.
--
-- 1. Remove ai_ticketing_enabled: not part of the published matrix. Feature
--    gating for AI ticketing falls back to the code matrix (Growth+), so
--    behavior is unchanged. Assignments are removed by FK cascade.
-- 2. data_tokenization_enabled / on_premise_deployment_enabled stay (they are
--    Enterprise features) but become internal-only: label NULL keeps them out
--    of the public pricing_plans_with_features view — the Enterprise card is
--    custom-rendered, not matrix-driven.
-- 3. Add the Enterprise-card features that had no permission code yet, all
--    label NULL (internal-only), default 'false', enabled on enterprise only.
--    Already covered elsewhere: whitelabel_enabled (Full White Labeling),
--    sso_saml_enabled (SSO & SAML Authentication).
--
-- Idempotent.

DELETE FROM public.plan_permissions
WHERE permission_code = 'ai_ticketing_enabled';

UPDATE public.plan_permissions
SET label = NULL, updated_at = now()
WHERE permission_code IN (
  'data_tokenization_enabled',
  'on_premise_deployment_enabled'
) AND label IS NOT NULL;

INSERT INTO public.plan_permissions
  (permission_code, default_value, label, data_type, description, is_active)
VALUES
  ('custom_integration_enabled', 'false', NULL, 'boolean',
   'Enterprise: custom integrations built for the customer.', true),
  ('custom_features_enabled', 'false', NULL, 'boolean',
   'Enterprise: bespoke product features.', true),
  ('mobile_apps_enabled', 'false', NULL, 'boolean',
   'Enterprise: mobile app access.', true),
  ('sla_enabled', 'false', NULL, 'boolean',
   'Enterprise: guaranteed service-level agreement.', true),
  ('dedicated_account_manager_enabled', 'false', NULL, 'boolean',
   'Enterprise: dedicated account manager.', true),
  ('e2e_encryption_enabled', 'false', NULL, 'boolean',
   'Enterprise: end-to-end encryption.', true),
  ('custom_api_development_enabled', 'false', NULL, 'boolean',
   'Enterprise: custom API development.', true),
  ('advanced_analytics_enabled', 'false', NULL, 'boolean',
   'Enterprise: advanced analytics.', true)
ON CONFLICT (permission_code) DO NOTHING;

INSERT INTO public.plan_permissions_assignment
  (id, permission_code, plan_id, limit_value, is_active)
SELECT gen_random_uuid(), v.code, 'enterprise', 'true', true
FROM (VALUES
  ('custom_integration_enabled'),
  ('custom_features_enabled'),
  ('mobile_apps_enabled'),
  ('sla_enabled'),
  ('dedicated_account_manager_enabled'),
  ('e2e_encryption_enabled'),
  ('custom_api_development_enabled'),
  ('advanced_analytics_enabled')
) AS v(code)
WHERE NOT EXISTS (
  SELECT 1 FROM public.plan_permissions_assignment a
  WHERE a.permission_code = v.code AND a.plan_id = 'enterprise'
);
