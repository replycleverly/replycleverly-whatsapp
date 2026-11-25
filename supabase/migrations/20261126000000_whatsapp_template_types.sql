-- WhatsApp template types: authentication templates + favourites.
--
-- The template builder now offers more kinds of template (limited time offer, carousel, flows,
-- authentication / OTP, catalog, multi-product, call permission). An authentication template has
-- Meta's AUTHENTICATION category, so the category check is widened. A template can also be starred.
--
-- Deploy ordering: purely additive, so it is safe to apply BEFORE or AFTER the dashboard build that
-- uses it - but apply it before anyone creates an OTP template, or that save is refused by the old
-- check. No existing row is changed.

ALTER TABLE public.wa_templates DROP CONSTRAINT IF EXISTS wa_templates_category_check;
ALTER TABLE public.wa_templates
  ADD CONSTRAINT wa_templates_category_check
  CHECK (category IN ('MARKETING', 'UTILITY', 'AUTHENTICATION'));

ALTER TABLE public.wa_templates
  ADD COLUMN IF NOT EXISTS is_favorite boolean NOT NULL DEFAULT false;
