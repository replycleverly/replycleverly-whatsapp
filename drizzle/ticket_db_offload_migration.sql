-- ReplyCleverly — offload ticket numbering + timeline logging to the database.
-- Reference generation and the timeline audit trail now happen in triggers,
-- so a ticket INSERTed from anywhere (dashboard, n8n, edge function, SQL)
-- gets a correct atomic reference and a complete timeline without any app
-- code in the loop.
--
-- Attribution: the app sets transaction-local settings before it writes —
--   set_config('app.actor_id', <uuid>, true)
--   set_config('app.ip_address', <ip>, true)
--   set_config('app.user_agent', <ua>, true)
-- The triggers read them; writes from outside the app log as 'system'
-- (or 'ai' when tickets.metadata.createdByAi is true).

-- ── 1) Number generation ────────────────────────────────────────────────
-- Prefix + start come from teams.customer_service_config->'general'
-- (ticketPrefix / ticketStart, defaults TKT / 1000). p_leading defaults to 5
-- to match the app's TKT-01000 format.
CREATE OR REPLACE FUNCTION public.create_team_ticket_number(
  p_team_id uuid,
  p_leading integer DEFAULT 5
)
RETURNS text
LANGUAGE plpgsql
AS $function$
DECLARE
  v_prefix text;
  v_start  bigint;
  v_number bigint;
BEGIN
  SELECT
    COALESCE(
      NULLIF(
        regexp_replace(TRIM(customer_service_config->'general'->>'ticketPrefix'), '-+$', ''),
        ''
      ),
      'TKT'
    ),
    COALESCE(NULLIF(customer_service_config->'general'->>'ticketStart', '')::bigint, 1000)
  INTO v_prefix, v_start
  FROM public.teams
  WHERE id = p_team_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Team % not found.', p_team_id;
  END IF;

  -- Initialize the team's counter if this is the first ticket
  INSERT INTO public.team_ticket_counters (team_id, next_number)
  VALUES (p_team_id, v_start)
  ON CONFLICT (team_id) DO NOTHING;

  -- Atomically reserve the next ticket number (row lock serializes
  -- concurrent claims)
  UPDATE public.team_ticket_counters
  SET next_number = next_number + 1
  WHERE team_id = p_team_id
  RETURNING next_number - 1 INTO v_number;

  IF p_leading IS NULL OR p_leading < 1 THEN
    p_leading := 5;
  END IF;

  RETURN format('%s-%s', v_prefix, LPAD(v_number::text, p_leading, '0'));
END;
$function$;

-- ── 2) Auto-fill tickets.reference on INSERT ────────────────────────────
CREATE OR REPLACE FUNCTION public.set_ticket_reference()
RETURNS trigger
LANGUAGE plpgsql
AS $function$
BEGIN
  IF NEW.reference IS NULL OR TRIM(NEW.reference) = '' THEN
    NEW.reference := public.create_team_ticket_number(NEW.team_id);
  END IF;
  RETURN NEW;
END;
$function$;

DROP TRIGGER IF EXISTS trg_tickets_set_reference ON public.tickets;
CREATE TRIGGER trg_tickets_set_reference
  BEFORE INSERT ON public.tickets
  FOR EACH ROW EXECUTE FUNCTION public.set_ticket_reference();

-- ── 3) Timeline: ticket created ─────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.log_ticket_creation()
RETURNS trigger
LANGUAGE plpgsql
AS $function$
DECLARE
  v_actor uuid    := NULLIF(current_setting('app.actor_id', true), '')::uuid;
  v_by_ai boolean := COALESCE(NEW.metadata->>'createdByAi', 'false') = 'true';
BEGIN
  INSERT INTO public.ticket_timeline_events
    (ticket_id, team_id, event_type, actor_id, actor_type, description,
     metadata, ip_address, user_agent)
  VALUES (
    NEW.id,
    NEW.team_id,
    'created',
    v_actor,
    CASE
      WHEN v_by_ai THEN 'ai'
      WHEN v_actor IS NOT NULL THEN 'agent'
      ELSE 'system'
    END,
    CASE WHEN v_by_ai THEN 'Ticket created by AI' ELSE 'Ticket created' END,
    jsonb_build_object(
      'reference', NEW.reference,
      'status', NEW.status,
      'priority', NEW.priority,
      'source', NEW.source
    ),
    NULLIF(current_setting('app.ip_address', true), ''),
    NULLIF(current_setting('app.user_agent', true), '')
  );
  RETURN NEW;
END;
$function$;

DROP TRIGGER IF EXISTS trg_tickets_log_creation ON public.tickets;
CREATE TRIGGER trg_tickets_log_creation
  AFTER INSERT ON public.tickets
  FOR EACH ROW EXECUTE FUNCTION public.log_ticket_creation();

-- ── 4) Timeline: status / priority / assignment / soft delete ───────────
CREATE OR REPLACE FUNCTION public.log_ticket_changes()
RETURNS trigger
LANGUAGE plpgsql
AS $function$
DECLARE
  v_actor uuid      := NULLIF(current_setting('app.actor_id', true), '')::uuid;
  v_actor_type text := CASE WHEN v_actor IS NOT NULL THEN 'agent' ELSE 'system' END;
  v_ip text         := NULLIF(current_setting('app.ip_address', true), '');
  v_ua text         := NULLIF(current_setting('app.user_agent', true), '');
  v_agent_name text;
  v_reason text;
BEGIN
  -- Status: CLOSED gets its own event (with the closing reason); leaving
  -- CLOSED/RESOLVED is a reopen; anything else is a plain status change.
  IF NEW.status IS DISTINCT FROM OLD.status THEN
    IF NEW.status = 'CLOSED' THEN
      v_reason := COALESCE(
        NULLIF(NEW.metadata->>'closingReason', ''),
        (SELECT label FROM public.ticket_closing_reasons
         WHERE id = NEW.closing_reason_id)
      );
      INSERT INTO public.ticket_timeline_events
        (ticket_id, team_id, event_type, actor_id, actor_type, description,
         metadata, ip_address, user_agent)
      VALUES (
        NEW.id, NEW.team_id, 'closed', v_actor, v_actor_type,
        CASE
          WHEN v_reason IS NULL THEN 'Ticket closed'
          ELSE format('Ticket closed (%s)', v_reason)
        END,
        jsonb_build_object('old_status', OLD.status, 'closingReason', v_reason),
        v_ip, v_ua
      );
    ELSIF OLD.status IN ('CLOSED', 'RESOLVED')
      AND NEW.status IN ('OPEN', 'PENDING') THEN
      INSERT INTO public.ticket_timeline_events
        (ticket_id, team_id, event_type, actor_id, actor_type, description,
         metadata, ip_address, user_agent)
      VALUES (
        NEW.id, NEW.team_id, 'reopened', v_actor, v_actor_type,
        'Ticket reopened',
        jsonb_build_object('old_status', OLD.status, 'new_status', NEW.status),
        v_ip, v_ua
      );
    ELSE
      INSERT INTO public.ticket_timeline_events
        (ticket_id, team_id, event_type, actor_id, actor_type, description,
         metadata, ip_address, user_agent)
      VALUES (
        NEW.id, NEW.team_id, 'status_changed', v_actor, v_actor_type,
        format('Status changed to %s', NEW.status),
        jsonb_build_object('old_status', OLD.status, 'new_status', NEW.status),
        v_ip, v_ua
      );
    END IF;
  END IF;

  IF NEW.priority IS DISTINCT FROM OLD.priority THEN
    INSERT INTO public.ticket_timeline_events
      (ticket_id, team_id, event_type, actor_id, actor_type, description,
       metadata, ip_address, user_agent)
    VALUES (
      NEW.id, NEW.team_id, 'priority_changed', v_actor, v_actor_type,
      format('Priority changed to %s', NEW.priority),
      jsonb_build_object('old_priority', OLD.priority, 'new_priority', NEW.priority),
      v_ip, v_ua
    );
  END IF;

  IF NEW.assigned_agent_id IS DISTINCT FROM OLD.assigned_agent_id THEN
    IF NEW.assigned_agent_id IS NULL THEN
      INSERT INTO public.ticket_timeline_events
        (ticket_id, team_id, event_type, actor_id, actor_type, description,
         metadata, ip_address, user_agent)
      VALUES (
        NEW.id, NEW.team_id, 'assigned', v_actor, v_actor_type,
        'Unassigned', '{}'::jsonb, v_ip, v_ua
      );
    ELSE
      SELECT COALESCE(NULLIF(TRIM(display_name), ''), email_id)
      INTO v_agent_name
      FROM public.user_profile
      WHERE id = NEW.assigned_agent_id;

      INSERT INTO public.ticket_timeline_events
        (ticket_id, team_id, event_type, actor_id, actor_type, description,
         metadata, ip_address, user_agent)
      VALUES (
        NEW.id, NEW.team_id, 'assigned', v_actor, v_actor_type,
        format('Assigned to %s', COALESCE(v_agent_name, 'agent')),
        jsonb_build_object('assigned_agent_id', NEW.assigned_agent_id),
        v_ip, v_ua
      );
    END IF;
  END IF;

  IF NEW.is_deleted = true AND OLD.is_deleted = false THEN
    INSERT INTO public.ticket_timeline_events
      (ticket_id, team_id, event_type, actor_id, actor_type, description,
       metadata, ip_address, user_agent)
    VALUES (
      NEW.id, NEW.team_id, 'deleted', v_actor, v_actor_type,
      'Ticket deleted', '{}'::jsonb, v_ip, v_ua
    );
  END IF;

  RETURN NEW;
END;
$function$;

DROP TRIGGER IF EXISTS trg_tickets_log_changes ON public.tickets;
CREATE TRIGGER trg_tickets_log_changes
  AFTER UPDATE ON public.tickets
  FOR EACH ROW EXECUTE FUNCTION public.log_ticket_changes();

-- ── 5) Timeline: comment added ──────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.log_ticket_comment()
RETURNS trigger
LANGUAGE plpgsql
AS $function$
DECLARE
  v_team uuid;
  v_actor uuid := COALESCE(
    NEW.author_id,
    NULLIF(current_setting('app.actor_id', true), '')::uuid
  );
BEGIN
  SELECT team_id INTO v_team FROM public.tickets WHERE id = NEW.ticket_id;
  IF v_team IS NULL THEN
    RETURN NEW;
  END IF;

  INSERT INTO public.ticket_timeline_events
    (ticket_id, team_id, event_type, actor_id, actor_type, description,
     metadata, ip_address, user_agent)
  VALUES (
    NEW.ticket_id,
    v_team,
    'comment_added',
    v_actor,
    COALESCE(
      NULLIF(NEW.author_type, ''),
      CASE WHEN v_actor IS NULL THEN 'system' ELSE 'agent' END
    ),
    CASE WHEN NEW.is_internal THEN 'Internal note added' ELSE 'Comment added' END,
    '{}'::jsonb,
    NULLIF(current_setting('app.ip_address', true), ''),
    NULLIF(current_setting('app.user_agent', true), '')
  );
  RETURN NEW;
END;
$function$;

DROP TRIGGER IF EXISTS trg_ticket_comments_log ON public.ticket_comments;
CREATE TRIGGER trg_ticket_comments_log
  AFTER INSERT ON public.ticket_comments
  FOR EACH ROW EXECUTE FUNCTION public.log_ticket_comment();
