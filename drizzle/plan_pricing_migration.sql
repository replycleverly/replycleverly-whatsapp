-- ReplyCleverly — per-interval pricing for plans (monthly/yearly), normalized
-- so plan_permissions_assignment (features) stay shared across intervals of
-- the same plan_id. Amounts mirror lib/stripe/config.ts PLAN_AMOUNTS_CENTS
-- (yearly = 12x monthly, no discount — charged in full upfront). `trial_days`
-- = 60 signals the "2 bonus months" granted via the Subscription Schedule
-- used at checkout (see app/api/billing/checkout/yearly/confirm) — not an
-- actual Stripe trial, but the customer-facing effect is the same.
-- NOTE: this table is for public display only (see pricing_plans_with_features
-- view) — it does not drive the actual Stripe checkout charge amounts.
CREATE TABLE IF NOT EXISTS public.plan_pricing (
  id                    uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  plan_id               text NOT NULL REFERENCES public.pricing_plans(id) ON DELETE CASCADE,
  billing_interval      text NOT NULL CHECK (billing_interval IN ('monthly', 'yearly')),
  price                 numeric(20, 4) NOT NULL,
  price_after_discount  numeric(20, 4) NOT NULL,
  billing_days          smallint NOT NULL,
  trial_days            smallint NOT NULL DEFAULT 0,
  is_active             boolean NOT NULL DEFAULT true,
  created_at            timestamptz NOT NULL DEFAULT now(),
  updated_at            timestamptz,
  UNIQUE (plan_id, billing_interval)
);

INSERT INTO public.plan_pricing
  (plan_id, billing_interval, price, price_after_discount, billing_days, trial_days)
VALUES
  ('free',       'monthly', 0,      0,      30,  0),
  ('starter',    'monthly', 49,     49,     30,  0),
  ('starter',    'yearly',  588,    588,    365, 60),
  ('growth',     'monthly', 99,     99,     30,  0),
  ('growth',     'yearly',  1188,   1188,   365, 60),
  ('scale',      'monthly', 299,    299,    30,  0),
  ('scale',      'yearly',  3588,   3588,   365, 60),
  ('enterprise', 'monthly', 0,      0,      30,  0)
ON CONFLICT (plan_id, billing_interval) DO NOTHING;
