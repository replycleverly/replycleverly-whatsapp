-- pricing_plans.features (hand-written marketing bullets) is no longer
-- used — the billing page's feature list has been removed rather than
-- rebuilt from plan_permissions, since that table holds raw flag data
-- (label + true/false/number), not curated copy.
ALTER TABLE public.pricing_plans DROP COLUMN IF EXISTS features;
