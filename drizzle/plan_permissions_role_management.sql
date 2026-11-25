-- ReplyCleverly — role_management_enabled: available on every subscribed
-- (paid) plan, and publicly labeled. Free stays on the default 'false'.
-- Idempotent.

UPDATE public.plan_permissions
SET label = 'Role Management', updated_at = now()
WHERE permission_code = 'role_management_enabled'
  AND label IS DISTINCT FROM 'Role Management';

INSERT INTO public.plan_permissions_assignment
  (id, permission_code, plan_id, limit_value, is_active)
SELECT gen_random_uuid(), 'role_management_enabled', v.plan, 'true', true
FROM (VALUES ('starter'), ('growth'), ('scale'), ('enterprise')) AS v(plan)
WHERE NOT EXISTS (
  SELECT 1 FROM public.plan_permissions_assignment a
  WHERE a.permission_code = 'role_management_enabled' AND a.plan_id = v.plan
);
