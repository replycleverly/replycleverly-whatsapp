-- The powered-by brand logo lives in chatbot_scripts.appearance.poweredByLogoUrl
-- (what the widget worker actually serves). teams.logo_url was a redundant
-- write target whose only reader was the Branding tab's own preview — a logo
-- uploaded there never reached the widget. Both logo upload actions and the
-- Branding tab now read/write appearance.poweredByLogoUrl directly.

ALTER TABLE public.teams DROP COLUMN IF EXISTS logo_url;
