-- Powered-by branding is configured per-widget in chatbot_scripts.appearance
-- (poweredByEnabled / poweredByName / poweredByLogoUrl) — the jsonb the
-- AI-agent wizard writes and the widget worker serves — and the whitelabel
-- entitlement is resolved at the ORG level (plan/add-on), so the team-level
-- copies were a redundant second source of truth. teams.logo_url stays: it is
-- the branding-tab logo and is written by the logo upload actions.

ALTER TABLE public.teams DROP COLUMN IF EXISTS powered_by_text;
ALTER TABLE public.teams DROP COLUMN IF EXISTS branding_enabled;
