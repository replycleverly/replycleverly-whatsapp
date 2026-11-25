-- WhatsApp Campaigns - automations: date reminders, drip sequences, and the
-- unsubscribe confirmation setting.
--
--   wa_automations             one row per automation (kind 'reminder' | 'drip'); the
--                              rules (template, mapping, timing, steps) live in `config`.
--   wa_automation_enrollments  who an automation has been applied to. UNIQUE
--                              (automation, contact, occurrence): a birthday reminder is
--                              one row per contact per day it fired ("2026-12-31"); a drip
--                              is one row per contact (occurrence ''), tracking its step.
--   campaigns.automation_id / automation_key
--                              every automated send is an ordinary campaign row, so the
--                              existing send queue, retries, opt-out checks, reports and
--                              "retry failed" all apply unchanged. key = the date for a
--                              reminder ("2026-12-31"), "step-<n>" for a drip step.
--   wa_settings                per-business switches (the STOP confirmation reply).
--
-- Deploy ordering: AFTER 20261124000000_whatsapp_campaigns.sql (needs wa_templates and
-- the campaigns columns) and BEFORE the dashboard build that reads these. Purely additive.

CREATE TABLE IF NOT EXISTS public.wa_automations (
  id             uuid PRIMARY KEY DEFAULT public.uuid_generate_v7(),
  team_id        uuid NOT NULL REFERENCES public.teams(id) ON DELETE CASCADE,
  connection_id  uuid REFERENCES public.channel_connections(id) ON DELETE SET NULL,
  kind           text NOT NULL CHECK (kind IN ('reminder', 'drip')),
  name           text NOT NULL,
  status         text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'active', 'paused')),
  config         jsonb NOT NULL DEFAULT '{}'::jsonb,
  activated_at   timestamptz,
  created_by     uuid REFERENCES public.user_profile(id) ON DELETE SET NULL,
  created_at     timestamptz NOT NULL DEFAULT now(),
  updated_at     timestamptz,
  is_deleted     boolean NOT NULL DEFAULT false,
  deleted_at     timestamptz
);
CREATE INDEX IF NOT EXISTS idx_wa_automations_team_kind
  ON public.wa_automations (team_id, kind, status) WHERE is_deleted = false;
ALTER TABLE public.wa_automations ENABLE ROW LEVEL SECURITY;

CREATE TABLE IF NOT EXISTS public.wa_automation_enrollments (
  id            uuid PRIMARY KEY DEFAULT public.uuid_generate_v7(),
  automation_id uuid NOT NULL REFERENCES public.wa_automations(id) ON DELETE CASCADE,
  team_id       uuid NOT NULL REFERENCES public.teams(id) ON DELETE CASCADE,
  contact_id    uuid NOT NULL REFERENCES public.contacts(id) ON DELETE CASCADE,
  occurrence    text NOT NULL DEFAULT '',
  step_index    integer NOT NULL DEFAULT 0,
  -- When the drip's current step is due; also a short lease while a worker handles it.
  next_run_at   timestamptz,
  status        text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'completed', 'exited')),
  exit_reason   text,
  enrolled_at   timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_wa_enrollments_automation_contact_occurrence
  ON public.wa_automation_enrollments (automation_id, contact_id, occurrence);
CREATE INDEX IF NOT EXISTS idx_wa_enrollments_due
  ON public.wa_automation_enrollments (next_run_at) WHERE status = 'active';
ALTER TABLE public.wa_automation_enrollments ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.campaigns
  ADD COLUMN IF NOT EXISTS automation_id  uuid REFERENCES public.wa_automations(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS automation_key text;

CREATE UNIQUE INDEX IF NOT EXISTS uq_campaigns_automation_key
  ON public.campaigns (automation_id, automation_key)
  WHERE automation_id IS NOT NULL AND automation_key IS NOT NULL;

CREATE TABLE IF NOT EXISTS public.wa_settings (
  team_id                   uuid PRIMARY KEY REFERENCES public.teams(id) ON DELETE CASCADE,
  -- Reply "You've been unsubscribed" when a customer who received a campaign replies STOP.
  -- OFF by default: the business's AI agent already answers customer messages, so a second
  -- automatic reply would normally be a double reply. Opt in from the Automations page.
  unsubscribe_reply_enabled boolean NOT NULL DEFAULT false,
  -- NULL = use the built-in text in the customer's language.
  unsubscribe_reply_text    text,
  updated_at                timestamptz
);
ALTER TABLE public.wa_settings ENABLE ROW LEVEL SECURITY;
