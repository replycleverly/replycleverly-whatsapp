-- Display label for each addon's purchase button, previously hardcoded in
-- components/dashboard/billing/addons.tsx.
ALTER TABLE public.addon_pricing
  ADD COLUMN IF NOT EXISTS label text;

UPDATE public.addon_pricing SET label = '1,000 credits' WHERE addon_code = 'credits_1k';
UPDATE public.addon_pricing SET label = '3,000 credits' WHERE addon_code = 'credits_3k';
UPDATE public.addon_pricing SET label = '8,000 credits' WHERE addon_code = 'credits_8k';
UPDATE public.addon_pricing SET label = '+1 Business' WHERE addon_code = 'extra_business';
UPDATE public.addon_pricing SET label = 'Whitelabel' WHERE addon_code = 'whitelabel';
UPDATE public.addon_pricing SET label = 'Onboarding' WHERE addon_code = 'onboarding';

ALTER TABLE public.addon_pricing
  ALTER COLUMN label SET NOT NULL;
