-- Questionnaires become a plan feature, available from the Scale plan up.
--
-- Adds the plan_permissions code `questionnaires_enabled` (features.questionnaires)
-- and assigns it per standard plan: true for scale and enterprise, false for
-- the rest. `default_value` is false, so a plan with no assignment row (e.g. a
-- per-tenant enterprise plan id) is off until the admin panel switches it on.
--
-- plan_permissions_assignment has no unique key on (plan_id, permission_code),
-- so assignments are inserted only where no row exists; existing rows and an
-- existing plan_permissions code are left alone, which also makes this safe to
-- re-run.
--
-- Deploy ordering: apply BEFORE the dashboard build that checks the code. A
-- code missing from this table resolves to "off" for every plan.

INSERT INTO public.plan_permissions
  (permission_code, default_value, description, data_type, is_active, label)
VALUES
  ('questionnaires_enabled', 'false', 'Feedback questionnaires and surveys.', 'boolean', true, 'Questionnaires')
ON CONFLICT DO NOTHING;

INSERT INTO public.plan_permissions_assignment
  (id, plan_id, permission_code, is_active, limit_value)
SELECT gen_random_uuid(),
       p.plan_id,
       'questionnaires_enabled',
       true,
       CASE WHEN p.rank >= 3 THEN 'true' ELSE 'false' END
FROM (VALUES ('free', 0), ('starter', 1), ('growth', 2), ('scale', 3), ('enterprise', 4))
       AS p(plan_id, rank)
WHERE EXISTS (SELECT 1 FROM public.pricing_plans pp WHERE pp.id = p.plan_id)
  AND NOT EXISTS (
    SELECT 1
    FROM public.plan_permissions_assignment a
    WHERE a.plan_id = p.plan_id AND a.permission_code = 'questionnaires_enabled'
  );
