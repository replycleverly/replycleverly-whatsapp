-- 1) integration_providers.feature_key → plan_permission_key: the column
--    references plan_permissions.permission_code (the plan-gating source of
--    truth), so name it accordingly. Legacy PlanFeatures matrix keys (e.g.
--    'whatsapp', 'aiVoice') remain valid values — the resolver in
--    lib/integrations/catalog.ts checks the matrix first, then permission
--    codes.
-- 2) One plan_permissions code per review platform (label NULL = internal
--    gate, hidden from the pricing page), with assignments matching the
--    previous behavior: standard platforms from Starter up (was
--    enabled_channels = 'all'), Custom API from Scale up (was
--    api_integrations_enabled).
-- Idempotent.

DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = 'integration_providers'
      AND column_name = 'feature_key'
  ) THEN
    ALTER TABLE public.integration_providers
      RENAME COLUMN feature_key TO plan_permission_key;
  END IF;
END $$;

INSERT INTO public.plan_permissions
  (permission_code, default_value, description, data_type, is_active, label)
SELECT v.code, 'false', v.description, 'boolean', true, NULL
FROM (VALUES
  ('review_google_enabled',      'Google Business Profile review platform (connect, sync, reply).'),
  ('review_trustpilot_enabled',  'Trustpilot review platform.'),
  ('review_tripadvisor_enabled', 'TripAdvisor review platform.'),
  ('review_booking_enabled',     'Booking.com review platform.'),
  ('review_yelp_enabled',        'Yelp review platform.'),
  ('review_airbnb_enabled',      'Airbnb review templates (manual replies).'),
  ('review_custom_api_enabled',  'Custom review platform via webhook / REST API.')
) AS v(code, description)
WHERE NOT EXISTS (
  SELECT 1 FROM public.plan_permissions p WHERE p.permission_code = v.code
);

-- Standard platforms: Starter and up (mirrors enabled_channels = 'all').
INSERT INTO public.plan_permissions_assignment
  (id, plan_id, permission_code, limit_value, is_active)
SELECT gen_random_uuid(), plans.plan_id, codes.code, 'true', true
FROM (VALUES ('starter'), ('growth'), ('scale'), ('enterprise')) AS plans(plan_id)
CROSS JOIN (VALUES
  ('review_google_enabled'),
  ('review_trustpilot_enabled'),
  ('review_tripadvisor_enabled'),
  ('review_booking_enabled'),
  ('review_yelp_enabled'),
  ('review_airbnb_enabled')
) AS codes(code)
WHERE NOT EXISTS (
  SELECT 1 FROM public.plan_permissions_assignment a
  WHERE a.plan_id = plans.plan_id AND a.permission_code = codes.code
);

-- Custom review API: Scale and up (mirrors api_integrations_enabled).
INSERT INTO public.plan_permissions_assignment
  (id, plan_id, permission_code, limit_value, is_active)
SELECT gen_random_uuid(), plans.plan_id, 'review_custom_api_enabled', 'true', true
FROM (VALUES ('scale'), ('enterprise')) AS plans(plan_id)
WHERE NOT EXISTS (
  SELECT 1 FROM public.plan_permissions_assignment a
  WHERE a.plan_id = plans.plan_id
    AND a.permission_code = 'review_custom_api_enabled'
);

-- Point the review catalog rows at their own permission codes.
UPDATE public.integration_providers SET plan_permission_key = 'review_google_enabled'      WHERE key = 'review_google';
UPDATE public.integration_providers SET plan_permission_key = 'review_trustpilot_enabled'  WHERE key = 'review_trustpilot';
UPDATE public.integration_providers SET plan_permission_key = 'review_tripadvisor_enabled' WHERE key = 'review_tripadvisor';
UPDATE public.integration_providers SET plan_permission_key = 'review_booking_enabled'     WHERE key = 'review_booking';
UPDATE public.integration_providers SET plan_permission_key = 'review_yelp_enabled'        WHERE key = 'review_yelp';
UPDATE public.integration_providers SET plan_permission_key = 'review_airbnb_enabled'      WHERE key = 'review_airbnb';
UPDATE public.integration_providers SET plan_permission_key = 'review_custom_api_enabled'  WHERE key = 'review_custom';
