-- WhatsApp Campaigns - owner alerts.
--
--   wa_alert_settings   one row per business: who gets a WhatsApp message when a template is approved or
--                       rejected, or a campaign finishes / fails / pauses, and an optional approved
--                       template to use when WhatsApp's 24-hour window is closed.
--
-- Deploy ordering: after 20261129000000_whatsapp_journeys.sql. Purely additive (one new table).

CREATE TABLE IF NOT EXISTS public.wa_alert_settings (
  team_id            uuid PRIMARY KEY REFERENCES public.teams(id) ON DELETE CASCADE,
  recipient_phone    text,                                    -- digits only, with country code
  notify_templates   boolean NOT NULL DEFAULT false,          -- template approved / rejected
  notify_campaigns   boolean NOT NULL DEFAULT false,          -- campaign finished / failed / paused
  fallback_template  text,                                    -- approved template with one {{1}} body variable
  fallback_language  text NOT NULL DEFAULT 'en',
  updated_at         timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.wa_alert_settings ENABLE ROW LEVEL SECURITY;
