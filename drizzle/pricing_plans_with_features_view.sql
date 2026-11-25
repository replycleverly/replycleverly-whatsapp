-- ReplyCleverly — pricing plans joined with all active, publicly-labeled
-- feature values and per-interval pricing.
-- `features`: every active plan_permissions row with a label (label IS NULL
--   => internal-only, not shown), using the plan's assignment override when
--   present, otherwise the permission's default_value.
-- `pricing`: every active plan_pricing row (monthly/yearly) for the plan.
--   Empty for plans where is_custom_pricing = true (e.g. Enterprise) — the
--   consumer should check is_custom_pricing and render "Contact us" instead
--   of iterating an empty pricing array as if it were an error.
-- Uses correlated subqueries (not a join) for each array so the two
-- one-to-many relations (features, pricing) don't fan out against each other.
DROP VIEW IF EXISTS public.pricing_plans_with_features;

CREATE VIEW public.pricing_plans_with_features AS
SELECT
  pp.id,
  pp.name,
  pp.slogan,
  pp.price,
  pp.price_after_discount,
  pp.is_active,
  pp.is_trial,
  pp.is_popular,
  pp.is_visible_to_public,
  pp.billing_days,
  pp.is_custom_pricing,
  (
    SELECT COALESCE(
      jsonb_agg(
        jsonb_build_object(
          'label', ppm.label,
          'value', COALESCE(ppa.limit_value, ppm.default_value)
        ) ORDER BY ppm.label
      ) FILTER (
        WHERE ppm.label IS NOT NULL
          AND COALESCE(ppa.limit_value, ppm.default_value) IS NOT NULL
      ),
      '[]'::jsonb
    )
    FROM public.plan_permissions ppm
    LEFT JOIN public.plan_permissions_assignment ppa
      ON ppa.plan_id = pp.id
      AND ppa.permission_code = ppm.permission_code
      AND ppa.is_active = true
    WHERE ppm.is_active = true
  ) AS features,
  (
    SELECT COALESCE(
      jsonb_agg(
        jsonb_build_object(
          'interval', pr.billing_interval,
          'price', pr.price,
          'price_after_discount', pr.price_after_discount,
          'billing_days', pr.billing_days,
          'trial_days', pr.trial_days
        ) ORDER BY pr.billing_days
      ),
      '[]'::jsonb
    )
    FROM public.plan_pricing pr
    WHERE pr.plan_id = pp.id AND pr.is_active = true
  ) AS pricing
FROM public.pricing_plans pp
WHERE pp.is_visible_to_public = true
ORDER BY pp.price;
