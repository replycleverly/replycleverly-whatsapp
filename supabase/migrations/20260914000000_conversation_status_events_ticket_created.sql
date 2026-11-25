-- conversation_status_events — record a close that handed the follow-up to a ticket.
--
-- WHY
-- When a customer asks for a person (or the intent engine judges a complaint)
-- and no agent is available, handleNoAgentsAvailable raises a support ticket and
-- tells the customer. Until now the conversation was then left open in the
-- Unassigned tab, where nothing ever closed it: the AI-only idle alarm skips a
-- conversation a human was asked for, so it sat there until the 7-day sweep.
--
-- The chat worker now resolves it at that moment — the ticket owns the
-- follow-up, and an open chat nobody can answer is not a queue entry, it is
-- clutter. That close needs its own source so the thread marker and the
-- Activity timeline say WHY it closed: "closed into a ticket" is a different
-- fact from "closed on a timer" (idle_timeout / idle_cron) or "closed by an
-- agent" (dashboard), and reusing one of those would make the ticket-backed
-- closes indistinguishable in reporting.
--
-- NEW SOURCE
--   'ticket_created' — the conversation was resolved because a support ticket
--                      now carries the follow-up. Written by the chat worker
--                      (workers/rc-widget-websocket/utils/supabase.ts →
--                      resolveConversationForTicket).
--
-- DEPLOY ORDERING: this lands BEFORE the chat worker build that writes the new
-- value — the CHECK constraint must already accept it or every insert fails and
-- the close loses its marker. Nothing reads it before then: the dashboard
-- timeline renders whatever rows exist.
--
-- No backfill. The conversations already closed by the 7-day sweep were closed
-- by that sweep and are honestly recorded as 'idle_cron'; relabelling them would
-- put a transition that never happened into an audit trail.

ALTER TABLE public.conversation_status_events
  DROP CONSTRAINT IF EXISTS conversation_status_events_source_check;

ALTER TABLE public.conversation_status_events
  ADD CONSTRAINT conversation_status_events_source_check
  CHECK (source IN (
    'dashboard',
    'idle_timeout',
    'csat_rating',
    'idle_cron',
    'backfill',
    -- The dispatcher DO: 'escalation' when a conversation joins the waiting
    -- queue, 'agent_timeout' when its wait window expires into a ticket.
    'escalation',
    'agent_timeout',
    -- The chat worker: closed because a support ticket took over the follow-up.
    'ticket_created'
  ));

COMMENT ON COLUMN public.conversation_status_events.source IS
  'Which writer recorded it: dashboard = the Resolve button; idle_timeout / idle_cron = the chat worker''s timers; csat_rating = a rating reply closing the loop; escalation / agent_timeout = the AgentDispatcher DO; ticket_created = the chat worker closing a chat whose follow-up moved to a support ticket; backfill = reconstructed by an earlier migration.';
