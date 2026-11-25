-- SLA tracking for Customer Service tickets (2026-07-28).
--
-- Customer Service → General → "Priority & SLA Targets" lets a business set,
-- per priority, a first-response and a resolution target (now stored as whole
-- MINUTES in teams.customer_service_config.general.slaTargets). Until now those
-- targets were saved but never measured against anything. This migration makes
-- them real:
--
--   * tickets.first_response_at     — stamped ONCE, the first time a HUMAN agent
--     posts a PUBLIC reply. Two sources feed it (whichever happens first wins):
--       - a ticket comment with author_type='agent' AND is_internal=false, or
--       - an agent chat message (messages.sender_type='agent', is_internal=false)
--         on the ticket's linked conversation.
--     AI/bot replies (sender_type='bot') and internal notes never count.
--   * tickets.first_response_due_at — created_at + firstResponseMinutes target
--   * tickets.resolution_due_at     — created_at + resolutionMinutes target
--
-- The two *_due_at deadlines are SNAPSHOTTED at insert time from the team's
-- config, so later editing the SLA config never rewrites the deadline of an
-- existing ticket. Breach is then a pure comparison the app does on read
-- (lib/customer-service/sla.ts → computeTicketSla).
--
-- Forward-looking: a ticket only gets deadlines if the team's config carries
-- numeric minute targets at the moment the ticket is created. Teams that have
-- not yet re-saved General in the new (minutes) format simply get no deadlines
-- on new tickets until they do — no error, no bad data.

-- ── 1) Columns ──────────────────────────────────────────────────────────────
ALTER TABLE public.tickets
  ADD COLUMN IF NOT EXISTS first_response_at     timestamptz,
  ADD COLUMN IF NOT EXISTS first_response_due_at timestamptz,
  ADD COLUMN IF NOT EXISTS resolution_due_at     timestamptz;

-- conversation_id is used by the message-driven first-response trigger below;
-- index it so stamping does not scan the tickets table on every chat message.
CREATE INDEX IF NOT EXISTS idx_tickets_conversation_id
  ON public.tickets (conversation_id);

-- Partial indexes for "overdue and still unanswered / unresolved" scans
-- (future SLA-breach reporting), kept tiny by excluding met/closed rows.
CREATE INDEX IF NOT EXISTS idx_tickets_first_response_due
  ON public.tickets (first_response_due_at)
  WHERE first_response_at IS NULL AND is_deleted = false;

CREATE INDEX IF NOT EXISTS idx_tickets_resolution_due
  ON public.tickets (resolution_due_at)
  WHERE resolved_at IS NULL AND is_deleted = false;

-- ── 2) Snapshot SLA deadlines at ticket creation ────────────────────────────
CREATE OR REPLACE FUNCTION public.set_ticket_sla_deadlines()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $function$
DECLARE
  v_sla     jsonb;
  v_fr_min  integer;
  v_res_min integer;
  v_created timestamptz := COALESCE(NEW.created_at, now());
BEGIN
  SELECT customer_service_config #> '{general,slaTargets}' -> NEW.priority::text
    INTO v_sla
  FROM public.teams
  WHERE id = NEW.team_id;

  IF v_sla IS NOT NULL THEN
    v_fr_min  := NULLIF(v_sla ->> 'firstResponseMinutes', '')::integer;
    v_res_min := NULLIF(v_sla ->> 'resolutionMinutes', '')::integer;
  END IF;

  IF NEW.first_response_due_at IS NULL
     AND v_fr_min IS NOT NULL AND v_fr_min > 0 THEN
    NEW.first_response_due_at := v_created + make_interval(mins => v_fr_min);
  END IF;

  IF NEW.resolution_due_at IS NULL
     AND v_res_min IS NOT NULL AND v_res_min > 0 THEN
    NEW.resolution_due_at := v_created + make_interval(mins => v_res_min);
  END IF;

  RETURN NEW;
END;
$function$;

DROP TRIGGER IF EXISTS trg_tickets_set_sla_deadlines ON public.tickets;
CREATE TRIGGER trg_tickets_set_sla_deadlines
  BEFORE INSERT ON public.tickets
  FOR EACH ROW EXECUTE FUNCTION public.set_ticket_sla_deadlines();

-- ── 3) First response: from a public agent ticket comment ───────────────────
CREATE OR REPLACE FUNCTION public.set_ticket_first_response_from_comment()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $function$
BEGIN
  IF NEW.author_type = 'agent' AND NEW.is_internal = false THEN
    UPDATE public.tickets
      SET first_response_at = COALESCE(first_response_at, NEW.created_at)
    WHERE id = NEW.ticket_id
      AND first_response_at IS NULL;
  END IF;
  RETURN NEW;
END;
$function$;

DROP TRIGGER IF EXISTS trg_ticket_comments_set_first_response ON public.ticket_comments;
CREATE TRIGGER trg_ticket_comments_set_first_response
  AFTER INSERT ON public.ticket_comments
  FOR EACH ROW EXECUTE FUNCTION public.set_ticket_first_response_from_comment();

-- ── 4) First response: from a human agent chat message ──────────────────────
-- Escalated chat tickets are answered in the conversation, not via a ticket
-- comment. Stamp the linked ticket(s) when the first agent message lands.
CREATE OR REPLACE FUNCTION public.set_ticket_first_response_from_message()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $function$
BEGIN
  IF lower(NEW.sender_type) = 'agent' AND NEW.is_internal = false THEN
    UPDATE public.tickets
      SET first_response_at = COALESCE(first_response_at, NEW.created_at)
    WHERE conversation_id = NEW.conversation_id
      AND first_response_at IS NULL
      AND is_deleted = false;
  END IF;
  RETURN NEW;
END;
$function$;

DROP TRIGGER IF EXISTS trg_messages_set_ticket_first_response ON public.messages;
CREATE TRIGGER trg_messages_set_ticket_first_response
  AFTER INSERT ON public.messages
  FOR EACH ROW EXECUTE FUNCTION public.set_ticket_first_response_from_message();

-- ── 5) Backfill first_response_at for existing tickets ──────────────────────
-- So historical tickets report a first-response time too. Messages first
-- (usually the real first reply on escalated chats), then ticket comments;
-- each step only fills rows still NULL, so the earliest source wins per ticket.
UPDATE public.tickets t
SET first_response_at = fr.first_at
FROM (
  SELECT conversation_id, MIN(created_at) AS first_at
  FROM public.messages
  WHERE lower(sender_type) = 'agent' AND is_internal = false
  GROUP BY conversation_id
) fr
WHERE t.conversation_id = fr.conversation_id
  AND t.first_response_at IS NULL;

UPDATE public.tickets t
SET first_response_at = fr.first_at
FROM (
  SELECT ticket_id, MIN(created_at) AS first_at
  FROM public.ticket_comments
  WHERE author_type = 'agent' AND is_internal = false
  GROUP BY ticket_id
) fr
WHERE t.id = fr.ticket_id
  AND t.first_response_at IS NULL;
