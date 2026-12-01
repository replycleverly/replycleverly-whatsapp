-- WhatsApp Campaigns - journeys: a drip sequence that can branch.
--
--   wa_automations.kind        now also accepts 'journey'. The steps live in `config` (a tree).
--   wa_automation_enrollments  gains the customer's place in the journey:
--                                node_id          the step they are on (steps have stable ids, so
--                                                 editing a running journey never moves anyone)
--                                wait_deadline    when a "wait" / "wait for a reaction" ends
--                                wait_started_at  when a "wait for a reaction" began (only actions
--                                                 AFTER this moment count)
--                                wait_event       what a "wait for a reaction" is listening for
--                                                 (set only while waiting; an incoming reply/tap/
--                                                 link/form/cart wakes those rows up early)
--   wa_journey_steps           one row each time a customer passes a step, so the report can show
--                              how many entered each step and which way they went.
--
-- Deploy ordering: AFTER 20261125000000_whatsapp_automations.sql and BEFORE the dashboard build that
-- creates journeys. Purely additive (the kind check is only widened). Drips and reminders are untouched.

ALTER TABLE public.wa_automations DROP CONSTRAINT IF EXISTS wa_automations_kind_check;
ALTER TABLE public.wa_automations
  ADD CONSTRAINT wa_automations_kind_check CHECK (kind IN ('reminder', 'drip', 'journey'));

ALTER TABLE public.wa_automation_enrollments
  ADD COLUMN IF NOT EXISTS node_id         text,
  ADD COLUMN IF NOT EXISTS wait_deadline   timestamptz,
  ADD COLUMN IF NOT EXISTS wait_started_at timestamptz,
  ADD COLUMN IF NOT EXISTS wait_event      text;

CREATE INDEX IF NOT EXISTS idx_wa_enrollments_waiting
  ON public.wa_automation_enrollments (contact_id) WHERE status = 'active' AND wait_event IS NOT NULL;

CREATE TABLE IF NOT EXISTS public.wa_journey_steps (
  id            uuid PRIMARY KEY DEFAULT public.uuid_generate_v7(),
  team_id       uuid NOT NULL REFERENCES public.teams(id) ON DELETE CASCADE,
  automation_id uuid NOT NULL REFERENCES public.wa_automations(id) ON DELETE CASCADE,
  enrollment_id uuid NOT NULL REFERENCES public.wa_automation_enrollments(id) ON DELETE CASCADE,
  contact_id    uuid NOT NULL REFERENCES public.contacts(id) ON DELETE CASCADE,
  node_id       text NOT NULL,
  -- sent | skipped | waited | reacted | timed_out | yes | no | tagged | ended
  outcome       text NOT NULL,
  at            timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_wa_journey_steps_report
  ON public.wa_journey_steps (automation_id, node_id, outcome);
CREATE INDEX IF NOT EXISTS idx_wa_journey_steps_enrollment
  ON public.wa_journey_steps (enrollment_id, at);
-- A step is recorded once per customer: a retried tick never counts it twice.
CREATE UNIQUE INDEX IF NOT EXISTS uq_wa_journey_steps_once
  ON public.wa_journey_steps (enrollment_id, node_id, outcome);
ALTER TABLE public.wa_journey_steps ENABLE ROW LEVEL SECURITY;
