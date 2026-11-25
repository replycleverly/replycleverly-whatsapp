-- ReplyCleverly — explicit flag for "contact us / custom quote" plans
-- (e.g. Enterprise), so this isn't inferred from id === 'enterprise' or
-- price === 0 (which is indistinguishable from an actually-free plan).
ALTER TABLE public.pricing_plans
  ADD COLUMN IF NOT EXISTS is_custom_pricing boolean NOT NULL DEFAULT false;

UPDATE public.pricing_plans
  SET is_custom_pricing = true
  WHERE id = 'enterprise';

-- Remove the $0/mo placeholder row now that is_custom_pricing marks it
-- explicitly; a "$0/month" price is misleading for a "contact us" plan.
DELETE FROM public.plan_pricing WHERE plan_id = 'enterprise';
