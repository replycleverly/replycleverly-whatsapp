-- ReplyCleverly — the AI credit allowance is a MONTHLY limit, not daily.
-- Rename permission_code ai_messages_per_day → ai_credits_per_month
-- (reverting the 2026-07-08 rename that went the other way) and fix the
-- label/description. Values are unchanged (50 free default / 2,000 / 5,000 /
-- 20,000 / -1); only the window semantics move: the websocket worker's usage
-- tracker and the dashboard meter both count against the calendar month.
--
-- plan_permissions_assignment.permission_code has an FK to
-- plan_permissions.permission_code WITHOUT ON UPDATE CASCADE, so the rename
-- is insert-new → repoint-children → delete-old. Idempotent.

INSERT INTO public.plan_permissions
  (permission_code, default_value, description, data_type, is_active, label)
SELECT
  'ai_credits_per_month',
  p.default_value,
  'Pooled AI credits included with the plan per month; -1 = unlimited',
  p.data_type,
  p.is_active,
  'AI Credits'
FROM public.plan_permissions p
WHERE p.permission_code = 'ai_messages_per_day'
  AND NOT EXISTS (
    SELECT 1 FROM public.plan_permissions
    WHERE permission_code = 'ai_credits_per_month'
  );

UPDATE public.plan_permissions_assignment
SET permission_code = 'ai_credits_per_month', updated_at = now()
WHERE permission_code = 'ai_messages_per_day';

DELETE FROM public.plan_permissions
WHERE permission_code = 'ai_messages_per_day';
