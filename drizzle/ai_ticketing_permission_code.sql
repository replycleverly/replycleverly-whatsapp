-- ReplyCleverly — make the ticketing gate data-driven.
-- The Tickets page and Settings → Tickets were gated by a hardcoded Growth+
-- tier rule in lib/plans/entitlements.ts (features.aiTicketing). This adds a
-- proper plan_permissions code so the database is the source of truth, seeded
-- to match the previous behavior exactly: free/starter = false (free via
-- default_value), growth+ = true.
-- Pairs with CODE_TO_FEATURE_KEYS in lib/plans/limits.ts.
INSERT INTO public.plan_permissions
  (permission_code, label, default_value, description, data_type, is_active)
VALUES (
  'ai_ticketing_enabled',
  'AI Ticketing',
  'false',
  'AI-created support tickets: the Tickets page and ticket settings.',
  'boolean',
  true
)
ON CONFLICT (permission_code) DO NOTHING;

INSERT INTO public.plan_permissions_assignment
  (id, plan_id, permission_code, limit_value, is_active)
SELECT gen_random_uuid(), v.plan_id, 'ai_ticketing_enabled', v.limit_value, true
FROM (VALUES
  ('starter', 'false'),
  ('growth', 'true'),
  ('scale', 'true'),
  ('enterprise', 'true')
) AS v(plan_id, limit_value)
WHERE NOT EXISTS (
  SELECT 1 FROM public.plan_permissions_assignment a
  WHERE a.plan_id = v.plan_id
    AND a.permission_code = 'ai_ticketing_enabled'
);
