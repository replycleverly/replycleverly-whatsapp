-- WhatsApp Campaigns - message templates, marketing opt-in, broadcast queue and
-- per-plan limits.
--
--   wa_templates               one row per WhatsApp message template (a draft or one
--                              submitted to Meta), scoped to a team + WhatsApp
--                              connection (channel_connections row).
--   contacts.wa_opt_in_*       mandatory marketing opt-in record. Default 'unknown':
--                              an existing contact is NEVER eligible for a marketing
--                              broadcast until someone records an opt-in.
--   campaigns / campaign_recipients
--                              the existing stub tables, extended with the template,
--                              the variable mapping and per-message delivery state.
--                              (campaign_id, to_address) is UNIQUE: a number can be
--                              queued once per campaign, which is the first of the
--                              three guards against a double send (the others are the
--                              queued -> sending claim and never retrying an
--                              ambiguous result).
--
-- Deploy ordering: this lands BEFORE the dashboard build that reads it. Nothing
-- existing reads the new columns/tables. Purely additive, so it is safe to apply
-- ahead of the code (existing rows keep working).

/* ── Marketing opt-in on contacts ─────────────────────────────────────────── */

ALTER TABLE public.contacts
  ADD COLUMN IF NOT EXISTS wa_opt_in_status text NOT NULL DEFAULT 'unknown',
  ADD COLUMN IF NOT EXISTS wa_opt_in_at timestamptz,
  ADD COLUMN IF NOT EXISTS wa_opt_in_source text,
  ADD COLUMN IF NOT EXISTS wa_opted_out_at timestamptz;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'contacts_wa_opt_in_status_check'
  ) THEN
    ALTER TABLE public.contacts
      ADD CONSTRAINT contacts_wa_opt_in_status_check
      CHECK (wa_opt_in_status IN ('opted_in', 'opted_out', 'unknown'));
  END IF;
END $$;

-- Phone lookups: CSV de-duplication and the inbound STOP handler.
CREATE INDEX IF NOT EXISTS idx_contacts_team_phone
  ON public.contacts (team_id, phone)
  WHERE phone IS NOT NULL AND is_deleted = false;

/* ── Templates ────────────────────────────────────────────────────────────── */

CREATE TABLE IF NOT EXISTS public.wa_templates (
  id                uuid PRIMARY KEY DEFAULT public.uuid_generate_v7(),
  team_id           uuid NOT NULL REFERENCES public.teams(id) ON DELETE CASCADE,
  connection_id     uuid NOT NULL REFERENCES public.channel_connections(id) ON DELETE CASCADE,
  name              text NOT NULL,
  language          text NOT NULL,
  category          text NOT NULL CHECK (category IN ('MARKETING', 'UTILITY')),
  -- DRAFT (never sent to Meta) or Meta's own status, upper-cased:
  -- PENDING | APPROVED | REJECTED | PAUSED | DISABLED | IN_APPEAL | ...
  status            text NOT NULL DEFAULT 'DRAFT',
  rejection_reason  text,
  meta_template_id  text,
  -- The Meta `components` array exactly as submitted (or last synced).
  components        jsonb NOT NULL DEFAULT '[]'::jsonb,
  -- The wizard's own form state, so duplicate / edit can rebuild the form
  -- without parsing components back.
  form              jsonb NOT NULL DEFAULT '{}'::jsonb,
  quality_score     text,
  submitted_at      timestamptz,
  last_synced_at    timestamptz,
  created_by        uuid REFERENCES public.user_profile(id) ON DELETE SET NULL,
  created_at        timestamptz NOT NULL DEFAULT now(),
  updated_at        timestamptz,
  is_deleted        boolean NOT NULL DEFAULT false,
  deleted_at        timestamptz
);

-- One live template per (connection, name, language) - Meta's own uniqueness rule.
CREATE UNIQUE INDEX IF NOT EXISTS uq_wa_templates_connection_name_lang
  ON public.wa_templates (connection_id, name, language)
  WHERE is_deleted = false;
CREATE INDEX IF NOT EXISTS idx_wa_templates_team_status
  ON public.wa_templates (team_id, status)
  WHERE is_deleted = false;
-- Template-status webhook lookup.
CREATE INDEX IF NOT EXISTS idx_wa_templates_meta_id
  ON public.wa_templates (meta_template_id)
  WHERE meta_template_id IS NOT NULL;

ALTER TABLE public.wa_templates ENABLE ROW LEVEL SECURITY;

/* ── Campaigns: template + mapping + schedule ─────────────────────────────── */

ALTER TABLE public.campaigns
  ADD COLUMN IF NOT EXISTS wa_connection_id uuid REFERENCES public.channel_connections(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS wa_template_id uuid REFERENCES public.wa_templates(id) ON DELETE SET NULL,
  -- { "1": { "type": "field"|"text", "value": "name" }, ... } - see lib/whatsapp-campaigns/variables.ts
  ADD COLUMN IF NOT EXISTS variable_mapping jsonb NOT NULL DEFAULT '{}'::jsonb,
  -- IANA zone the schedule was entered in, shown back to the user.
  ADD COLUMN IF NOT EXISTS timezone text,
  -- Where each tracked "Visit website" button really goes, keyed by button index:
  -- { "0": "https://shop.example/offer" }. Customers tap /public/r/<token>, which
  -- records the click and redirects here. Read from the DB, never from the URL,
  -- so the redirect cannot be abused as an open redirect.
  ADD COLUMN IF NOT EXISTS link_targets jsonb NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS started_at timestamptz,
  ADD COLUMN IF NOT EXISTS completed_at timestamptz;

CREATE INDEX IF NOT EXISTS idx_campaigns_due
  ON public.campaigns (scheduled_at)
  WHERE status = 'SCHEDULED' AND is_deleted = false;

/* ── Campaign recipients: per-message delivery state ──────────────────────── */

ALTER TABLE public.campaign_recipients
  ADD COLUMN IF NOT EXISTS wa_message_id text,
  ADD COLUMN IF NOT EXISTS attempts integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS next_attempt_at timestamptz,
  ADD COLUMN IF NOT EXISTS locked_at timestamptz,
  ADD COLUMN IF NOT EXISTS delivered_at timestamptz,
  ADD COLUMN IF NOT EXISTS read_at timestamptz,
  ADD COLUMN IF NOT EXISTS replied_at timestamptz,
  ADD COLUMN IF NOT EXISTS clicked_at timestamptz,
  ADD COLUMN IF NOT EXISTS opted_out_at timestamptz,
  ADD COLUMN IF NOT EXISTS error_code text,
  -- Unguessable per-recipient token used in the tracked link; click_count counts
  -- every real tap, clicked_at keeps the first one.
  ADD COLUMN IF NOT EXISTS link_token text,
  ADD COLUMN IF NOT EXISTS click_count integer NOT NULL DEFAULT 0,
  -- The parameters resolved for this recipient ({{1}} -> "Sara"), frozen at
  -- queue time so a later contact edit cannot change what was sent.
  ADD COLUMN IF NOT EXISTS template_variables jsonb NOT NULL DEFAULT '{}'::jsonb;

-- status: queued | sending | sent | delivered | read | failed | skipped | unknown
--   unknown = the request left but Meta's answer never arrived. It is NEVER
--   retried automatically (it may have been delivered); the report shows it.

CREATE UNIQUE INDEX IF NOT EXISTS uq_campaign_recipients_campaign_address
  ON public.campaign_recipients (campaign_id, to_address);
CREATE UNIQUE INDEX IF NOT EXISTS uq_campaign_recipients_link_token
  ON public.campaign_recipients (link_token)
  WHERE link_token IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_campaign_recipients_queue
  ON public.campaign_recipients (campaign_id, next_attempt_at)
  WHERE status = 'queued';
CREATE INDEX IF NOT EXISTS idx_campaign_recipients_wa_message
  ON public.campaign_recipients (wa_message_id)
  WHERE wa_message_id IS NOT NULL;
-- Inbound reply / STOP attribution looks up the number's recent sends.
CREATE INDEX IF NOT EXISTS idx_campaign_recipients_address_sent
  ON public.campaign_recipients (to_address, sent_at DESC)
  WHERE sent_at IS NOT NULL;
