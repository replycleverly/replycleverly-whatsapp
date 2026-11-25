-- Credits granted per period for the credits_* addons — previously hardcoded
-- as CREDIT_PACK_CREDITS in lib/stripe/config.ts. Null for addons that don't
-- grant credits (extra_business, onboarding, whitelabel).
ALTER TABLE public.addon_pricing
  ADD COLUMN IF NOT EXISTS credits integer;

UPDATE public.addon_pricing SET credits = 1000 WHERE addon_code = 'credits_1k';
UPDATE public.addon_pricing SET credits = 3000 WHERE addon_code = 'credits_3k';
UPDATE public.addon_pricing SET credits = 8000 WHERE addon_code = 'credits_8k';
