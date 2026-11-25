-- conversation_status_events — widen the log to cover escalations and timeouts.
--
-- WHY
-- The table already records every close and reopen, and conversation_agents
-- records every custody period. Between them sits the one lifecycle moment
-- nothing keeps a history of: the escalation. `conversations.escalated_at` is a
-- single column, rewritten by the next handover, so a conversation that was
-- escalated, claimed, released and escalated again remembers only the last one —
-- and one that timed out into a ticket remembers nothing about the wait at all
-- once assignment_status moves on.
--
-- That gap is what stops the three sources being merged into one honest
-- conversation timeline: everything else is per-occurrence, this is per-row.
-- Widening the existing log is deliberate — a separate escalation table would be
-- a second writer of the same history, and conversation_agents already proves
-- how easily two of those drift apart.
--
-- NEW STATUSES
--   'escalated' — the conversation entered the team's waiting queue. Written by
--                 the AgentDispatcher DO's enqueue handler, which CLAUDE.md
--                 already names as the single funnel every queueing path goes
--                 through (widget escalation, agent release, dashboard runtime).
--                 Only for a NEW queue entry: re-alerts and re-enqueues of a
--                 conversation already waiting are the same escalation.
--   'timed_out' — the wait window expired and the conversation fell back to a
--                 ticket. Written beside the existing assignment_status flip.
--
-- 'reopened' still has no writer (a resolved conversation is terminal today);
-- that is unchanged by this migration.
--
-- DEPLOY ORDERING: this lands BEFORE the chat worker build that writes the new
-- values — the CHECK constraint must already accept them or every insert fails.
-- Nothing reads them before then: the dashboard's timeline renders whatever rows
-- exist and simply shows no escalation entries until the worker ships.
--
-- No backfill. Unlike the resolve markers, there is nothing to reconstruct from:
-- a conversation's CURRENT escalated_at is either already visible as its live
-- waiting state or was overwritten long ago, and inventing timestamps for
-- escalations we cannot date would put fiction in an audit trail.

ALTER TABLE public.conversation_status_events
  DROP CONSTRAINT IF EXISTS conversation_status_events_status_check;

ALTER TABLE public.conversation_status_events
  ADD CONSTRAINT conversation_status_events_status_check
  CHECK (status IN ('resolved', 'reopened', 'escalated', 'timed_out'));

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
    'agent_timeout'
  ));

COMMENT ON TABLE public.conversation_status_events IS
  'One row per conversation lifecycle transition (escalated, timed out, resolved, reopened), in order. Renders as the thread markers and the Activity timeline; conversations.status stays the current-state column.';
COMMENT ON COLUMN public.conversation_status_events.source IS
  'Which writer recorded it: dashboard = the Resolve button; idle_timeout / idle_cron = the chat worker''s timers; csat_rating = a rating reply closing the loop; escalation / agent_timeout = the AgentDispatcher DO; backfill = reconstructed by an earlier migration.';
