-- ReplyCleverly — real Stripe Product/Price ids per (plan, interval), created
-- in the Stripe Dashboard. Monthly and yearly for the same plan use different
-- Stripe Products, so both ids are stored per-row rather than on pricing_plans.
-- stripe_price_id is what app/api/billing/checkout/route.ts passes directly as
-- the Checkout line item's `price` (see lib/stripe/plan-pricing.ts).
ALTER TABLE public.plan_pricing
  ADD COLUMN IF NOT EXISTS stripe_product_id text,
  ADD COLUMN IF NOT EXISTS stripe_price_id text;

UPDATE public.plan_pricing SET stripe_product_id = 'prod_UoTl2ppTEKACMY', stripe_price_id = 'price_1ToqnvGjJYk5MR3vQreKdYAp' WHERE plan_id = 'starter' AND billing_interval = 'monthly';
UPDATE public.plan_pricing SET stripe_product_id = 'prod_UoTlfEj323zi1W', stripe_price_id = 'price_1ToqoKGjJYk5MR3vtGGdnfEk' WHERE plan_id = 'growth'  AND billing_interval = 'monthly';
UPDATE public.plan_pricing SET stripe_product_id = 'prod_UoTmYAVBRKZplF', stripe_price_id = 'price_1ToqohGjJYk5MR3v1dNrC4fe' WHERE plan_id = 'scale'   AND billing_interval = 'monthly';
UPDATE public.plan_pricing SET stripe_product_id = 'prod_UoQrTMgUKJ7cUf', stripe_price_id = 'price_1Too03GjJYk5MR3vCG3Mkelg' WHERE plan_id = 'starter' AND billing_interval = 'yearly';
UPDATE public.plan_pricing SET stripe_product_id = 'prod_UoTiLNoyA5Yd8i', stripe_price_id = 'price_1ToqlTGjJYk5MR3vKL0lCrKb' WHERE plan_id = 'growth'  AND billing_interval = 'yearly';
UPDATE public.plan_pricing SET stripe_product_id = 'prod_UoTjklaE1zglFV', stripe_price_id = 'price_1ToqmRGjJYk5MR3vgEXQDGpk' WHERE plan_id = 'scale'   AND billing_interval = 'yearly';
UPDATE public.plan_pricing SET stripe_product_id = 'prod_UoVcif9FGz98q1', stripe_price_id = 'price_1Tosb6GjJYk5MR3vm838Dbcv' WHERE plan_id = 'free' AND billing_interval = 'monthly';
