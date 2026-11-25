-- pricing_plans and plan_pricing are easily confused (near-anagram names).
-- Document the distinction directly on the tables so it's visible from any
-- DB tool, not just the Drizzle schema comments.
COMMENT ON TABLE public.pricing_plans IS
  'Catalog of subscription plans (id = plan slug, e.g. starter/growth/scale). Holds display info: name, slogan, features. NOT per-interval pricing — see plan_pricing for the monthly/yearly price + Stripe ids for each plan. (Table name is easily confused with plan_pricing; this one is the PLAN catalog.)';

COMMENT ON TABLE public.plan_pricing IS
  'Per-(plan_id, billing_interval) pricing rows: one row per plan per monthly/yearly interval, with price and Stripe product/price ids for checkout. NOT the plan catalog — see pricing_plans for name/slogan/features. (Table name is easily confused with pricing_plans; this one is the PRICE detail per interval.)';

COMMENT ON COLUMN public.plan_pricing.plan_id IS
  'FK to pricing_plans.id (the plan catalog row this price belongs to).';
