-- ReplyCleverly — reconcile plan_permissions values with the PUBLISHED
-- pricing matrix (source of truth supplied by product, 2026-07). Six
-- mismatches existed between the published matrix and the stored rows:
--
--   Image Responses   published Starter+ (was Growth+)  → add starter
--   CTA Automation    published Starter+ (was Growth+)  → add starter
--   Smart Alerts      published Growth+  (was Starter+) → disable on starter
--   AI Smart Assist   published Growth+  (was Starter+) → disable on starter
--   AI Credits        published 2,000 / 5,000 / 20,000  (was 3,000 / 7,000 / 25,000)
--   KB Storage (MB)   published 5 / 250 / 1,024 / 3,072 (was 200 / 1,024 / 3,072 / 5,120)
--
-- Free values live on plan_permissions.default_value (free has no assignment
-- rows); paid tiers on plan_permissions_assignment. Enterprise is untouched
-- (unlimited / all-enabled). Idempotent.

-- Image Responses + CTA Automation now start on Starter.
INSERT INTO public.plan_permissions_assignment
  (id, permission_code, plan_id, limit_value, is_active)
SELECT gen_random_uuid(), v.code, v.plan, 'true', true
FROM (VALUES
  ('ai_image_responses_enabled', 'starter'),
  ('cta_automation_enabled', 'starter')
) AS v(code, plan)
WHERE NOT EXISTS (
  SELECT 1 FROM public.plan_permissions_assignment a
  WHERE a.permission_code = v.code AND a.plan_id = v.plan
);

-- Smart Alerts + AI Smart Assist move up to Growth: explicit false on Starter.
UPDATE public.plan_permissions_assignment
SET limit_value = 'false', updated_at = now()
WHERE plan_id = 'starter'
  AND permission_code IN ('smart_alerts_enabled', 'ai_chat_assist_enabled')
  AND limit_value IS DISTINCT FROM 'false';

-- AI messages per day (code renamed from ai_credits_per_month 2026-07-08 —
-- the worker's daily usage tracker reads ai_messages_per_day).
UPDATE public.plan_permissions_assignment
SET limit_value = v.value, updated_at = now()
FROM (VALUES
  ('starter', '2000'),
  ('growth', '5000'),
  ('scale', '20000')
) AS v(plan, value)
WHERE permission_code = 'ai_messages_per_day'
  AND plan_id = v.plan
  AND limit_value IS DISTINCT FROM v.value;

-- Knowledge-base storage (MB). Free = default_value (no assignment row).
UPDATE public.plan_permissions
SET default_value = '5', updated_at = now()
WHERE permission_code = 'knowledge_base_storage_mb'
  AND default_value IS DISTINCT FROM '5';

UPDATE public.plan_permissions_assignment
SET limit_value = v.value, updated_at = now()
FROM (VALUES
  ('starter', '250'),
  ('growth', '1024'),
  ('scale', '3072')
) AS v(plan, value)
WHERE permission_code = 'knowledge_base_storage_mb'
  AND plan_id = v.plan
  AND limit_value IS DISTINCT FROM v.value;
