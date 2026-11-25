-- ReplyCleverly — pricing catalog refresh: new Stripe Products/Prices for all
-- 3 plans. Unlike the original catalog, monthly and yearly now share ONE
-- Stripe Product per plan (not two) — the yearly Price uses a native
-- interval=month, interval_count=14 recurring price (confirmed via the
-- Stripe API: a subscription against it spans ~427 days end-to-end), so it
-- renews automatically every 14 months at full price with no Subscription
-- Schedule or other workaround needed.
UPDATE public.plan_pricing SET stripe_product_id = 'prod_UofnDfunEbm4ky', stripe_price_id = 'price_1Tp2S4GjJYk5MR3vEu1RXsIb', updated_at = now() WHERE plan_id = 'starter' AND billing_interval = 'monthly';
UPDATE public.plan_pricing SET stripe_product_id = 'prod_UofnDfunEbm4ky', stripe_price_id = 'price_1Tp2S5GjJYk5MR3vmsMrpkNv', updated_at = now() WHERE plan_id = 'starter' AND billing_interval = 'yearly';
UPDATE public.plan_pricing SET stripe_product_id = 'prod_Uofn4louoR5nOQ', stripe_price_id = 'price_1Tp2S5GjJYk5MR3vWxQlQZIR', updated_at = now() WHERE plan_id = 'growth'  AND billing_interval = 'monthly';
UPDATE public.plan_pricing SET stripe_product_id = 'prod_Uofn4louoR5nOQ', stripe_price_id = 'price_1Tp2S6GjJYk5MR3vFkctx0nC', updated_at = now() WHERE plan_id = 'growth'  AND billing_interval = 'yearly';
UPDATE public.plan_pricing SET stripe_product_id = 'prod_Uofnjab62UCsuM', stripe_price_id = 'price_1Tp2S6GjJYk5MR3v246Y6WID', updated_at = now() WHERE plan_id = 'scale'   AND billing_interval = 'monthly';
UPDATE public.plan_pricing SET stripe_product_id = 'prod_Uofnjab62UCsuM', stripe_price_id = 'price_1Tp2S7GjJYk5MR3vs4wYpJ7H', updated_at = now() WHERE plan_id = 'scale'   AND billing_interval = 'yearly';
