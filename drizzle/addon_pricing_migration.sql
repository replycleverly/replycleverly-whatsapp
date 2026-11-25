-- ReplyCleverly — catalog of non-plan add-ons (credit boosters, extra
-- business, onboarding, whitelabel), each mapped to a real Stripe
-- Product/Price created in the Stripe Dashboard. Mirrors plan_pricing's role
-- for the 3 subscription plans. stripe_product_id/stripe_price_id are filled
-- in once the Dashboard objects exist — until then checkout for that addon
-- is unavailable (see lib/stripe/addon-pricing.ts).
CREATE TABLE IF NOT EXISTS public.addon_pricing (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  addon_code        text NOT NULL UNIQUE,
  kind              text NOT NULL CHECK (kind IN ('one_time', 'recurring')),
  amount            numeric(20, 4) NOT NULL,
  stripe_product_id text,
  stripe_price_id   text,
  is_active         boolean NOT NULL DEFAULT true,
  created_at        timestamptz NOT NULL DEFAULT now(),
  updated_at        timestamptz
);

-- Credit boosters are now recurring (monthly) instead of one-time top-ups —
-- each renewal re-grants the tier's credits (see the webhook's invoice.paid
-- handler). All 6 currently share one Stripe Product (prod_UogtjYNnMCAHYs)
-- with a distinct Price each.
INSERT INTO public.addon_pricing (addon_code, kind, amount, stripe_product_id, stripe_price_id) VALUES
  ('credits_1k',      'recurring', 20,  'prod_UogtjYNnMCAHYs', 'price_1Tp3VcGjJYk5MR3v9r15Xs6Q'),
  ('credits_3k',      'recurring', 50,  'prod_UogtjYNnMCAHYs', 'price_1Tp3VdGjJYk5MR3vUOrqrtDt'),
  ('credits_8k',      'recurring', 100, 'prod_UogtjYNnMCAHYs', 'price_1Tp3VdGjJYk5MR3vDyz6guWx'),
  ('extra_business',  'recurring', 25,  'prod_UogtjYNnMCAHYs', 'price_1Tp3VeGjJYk5MR3v7I1n6Znv'),
  ('onboarding',      'one_time',  149, 'prod_UogtjYNnMCAHYs', 'price_1Tp3VeGjJYk5MR3vZd0jEBk5'),
  ('whitelabel',      'recurring', 25,  'prod_UogtjYNnMCAHYs', 'price_1Tp3VeGjJYk5MR3voLAPgp14')
ON CONFLICT (addon_code) DO NOTHING;

-- Recurring AI credit booster tracking. Null booster_tier = "No Booster".
ALTER TABLE public.organizations
  ADD COLUMN IF NOT EXISTS booster_tier text,
  ADD COLUMN IF NOT EXISTS stripe_booster_subscription_id text;
