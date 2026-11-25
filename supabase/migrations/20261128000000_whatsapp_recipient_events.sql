-- WhatsApp Campaigns: what each customer DID with a campaign message.
--
-- Delivered / read / failed are already timestamps on campaign_recipients. This table keeps the
-- rest, one row per action, so the campaign report can show exactly what a customer replied, which
-- button they tapped, which link they opened, that they unsubscribed, or that they filled in a form.
--
-- Deploy ordering: purely additive. Safe to apply BEFORE or AFTER the dashboard build that writes to it;
-- apply it before the build is used, or the report simply shows no action detail for new activity.

CREATE TABLE IF NOT EXISTS public.wa_recipient_events (
  id            uuid PRIMARY KEY DEFAULT public.uuid_generate_v7(),
  team_id       uuid NOT NULL REFERENCES public.teams(id) ON DELETE CASCADE,
  campaign_id   uuid NOT NULL REFERENCES public.campaigns(id) ON DELETE CASCADE,
  recipient_id  uuid NOT NULL REFERENCES public.campaign_recipients(id) ON DELETE CASCADE,
  -- reply | button | link | opted_out | form
  kind          text NOT NULL,
  -- The reply text, the button's label, the link opened, what the customer wrote to unsubscribe ...
  detail        text,
  -- Meta's id for the inbound message, so a redelivered webhook is not recorded twice.
  source_id     text,
  at            timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_wa_recipient_events_recipient
  ON public.wa_recipient_events (recipient_id, at);
CREATE INDEX IF NOT EXISTS idx_wa_recipient_events_campaign
  ON public.wa_recipient_events (campaign_id, kind);
CREATE UNIQUE INDEX IF NOT EXISTS uq_wa_recipient_events_source
  ON public.wa_recipient_events (recipient_id, kind, source_id)
  WHERE source_id IS NOT NULL;

ALTER TABLE public.wa_recipient_events ENABLE ROW LEVEL SECURITY;
