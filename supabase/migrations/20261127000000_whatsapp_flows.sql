-- WhatsApp Flows: forms built in ReplyCleverly, published to Meta, sent in templates, answers captured.
--
--   wa_flows            the forms a business built (our simple definition + what Meta returned).
--   wa_flow_responses   what a customer submitted in a Flow they opened from a campaign message.
--
-- Deploy ordering: purely additive (two new tables). Safe to apply BEFORE or AFTER the dashboard
-- build that uses them; apply it before anyone opens the Flow builder or a Flow answer arrives.

CREATE TABLE IF NOT EXISTS public.wa_flows (
  id                  uuid PRIMARY KEY DEFAULT public.uuid_generate_v7(),
  team_id             uuid NOT NULL REFERENCES public.teams(id) ON DELETE CASCADE,
  connection_id       uuid NOT NULL REFERENCES public.channel_connections(id) ON DELETE CASCADE,
  name                text NOT NULL,
  category            text NOT NULL DEFAULT 'OTHER',
  -- DRAFT | PUBLISHED | DEPRECATED (Meta's own words).
  status              text NOT NULL DEFAULT 'DRAFT',
  -- Meta's id for the Flow (what a template's FLOW button points at).
  meta_flow_id        text,
  -- The builder's own definition (questions etc.), so the form can be edited or copied.
  form                jsonb NOT NULL DEFAULT '{}'::jsonb,
  -- Flow JSON exactly as sent to Meta.
  flow_json           jsonb NOT NULL DEFAULT '{}'::jsonb,
  -- Meta's validation errors from the last save (empty = fine).
  validation_errors   jsonb NOT NULL DEFAULT '[]'::jsonb,
  preview_url         text,
  preview_expires_at  timestamptz,
  created_by          uuid REFERENCES public.user_profile(id) ON DELETE SET NULL,
  created_at          timestamptz NOT NULL DEFAULT now(),
  updated_at          timestamptz,
  is_deleted          boolean NOT NULL DEFAULT false,
  deleted_at          timestamptz
);

CREATE INDEX IF NOT EXISTS idx_wa_flows_team_status
  ON public.wa_flows (team_id, status)
  WHERE is_deleted = false;
CREATE INDEX IF NOT EXISTS idx_wa_flows_meta_id
  ON public.wa_flows (meta_flow_id)
  WHERE meta_flow_id IS NOT NULL;

ALTER TABLE public.wa_flows ENABLE ROW LEVEL SECURITY;

CREATE TABLE IF NOT EXISTS public.wa_flow_responses (
  id             uuid PRIMARY KEY DEFAULT public.uuid_generate_v7(),
  team_id        uuid NOT NULL REFERENCES public.teams(id) ON DELETE CASCADE,
  campaign_id    uuid REFERENCES public.campaigns(id) ON DELETE SET NULL,
  recipient_id   uuid REFERENCES public.campaign_recipients(id) ON DELETE SET NULL,
  contact_id     uuid REFERENCES public.contacts(id) ON DELETE SET NULL,
  -- Which of our forms it was, when the template points at one we built.
  flow_id        uuid REFERENCES public.wa_flows(id) ON DELETE SET NULL,
  -- Phone number the answers came from, digits only.
  from_address   text NOT NULL,
  -- Meta's id for the inbound message: a redelivered webhook must not store the answers twice.
  wa_message_id  text,
  -- The answers as Meta sent them (flow_token removed).
  answers        jsonb NOT NULL DEFAULT '{}'::jsonb,
  received_at    timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_wa_flow_responses_message
  ON public.wa_flow_responses (team_id, wa_message_id)
  WHERE wa_message_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_wa_flow_responses_campaign
  ON public.wa_flow_responses (campaign_id, received_at DESC)
  WHERE campaign_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_wa_flow_responses_team
  ON public.wa_flow_responses (team_id, received_at DESC);

ALTER TABLE public.wa_flow_responses ENABLE ROW LEVEL SECURITY;
