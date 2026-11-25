-- Comments inbox: manual, claim-free workflow.
--
-- 1. public.channel_inbound_events — one row per provider message id we have
--    taken in, keyed (channel, external_message_id). The chat worker inserts the
--    id with ON CONFLICT DO NOTHING BEFORE it creates anything, so a webhook the
--    provider delivers twice (Threads and Meta both do, sometimes at once) is
--    dropped atomically in the database instead of being left to a per-
--    conversation Durable Object that cannot see a sibling conversation (a
--    resolved thread reopens as a NEW conversation, and so a new room). Threads
--    comments were also ingested with no provider id at all, so nothing could
--    dedupe them.
--
-- 2. conversation_status_events.source gains 'agent_reply': a comment closed
--    automatically because an agent's public reply was posted. The thread marker
--    reads "Auto-resolved after reply".
--
-- Deploy ordering: this lands BEFORE the chat worker and dashboard that use
-- either (a worker inserting into a missing table logs and then ingests WITHOUT
-- the guard, so nothing is lost, but the dedupe is off until the table exists;
-- an 'agent_reply' event against the old CHECK is rejected and only costs the
-- marker). Old code ignores both, so landing the migration first is safe.
--
-- Idempotent: IF NOT EXISTS, and the CHECK is dropped and re-added.
--
-- Retention: rows only need to outlive the provider's redelivery window (hours).
-- The created_at index lets a periodic `DELETE ... WHERE created_at < now() -
-- interval '30 days'` stay cheap; nothing reads old rows.

CREATE TABLE IF NOT EXISTS public.channel_inbound_events (
  channel             text        NOT NULL,
  external_message_id text        NOT NULL,
  team_id             uuid        NOT NULL,
  created_at          timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (channel, external_message_id)
);

CREATE INDEX IF NOT EXISTS idx_channel_inbound_events_created_at
  ON public.channel_inbound_events (created_at);

-- Written only by the chat worker's service connection; no tenant ever reads it.
ALTER TABLE public.channel_inbound_events ENABLE ROW LEVEL SECURITY;

COMMENT ON TABLE public.channel_inbound_events IS
  'Idempotency ledger for provider webhooks: one row per (channel, provider message/comment id) the chat worker has taken in. A second delivery of the same id conflicts on the primary key and is dropped.';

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
    'escalation',
    'agent_timeout',
    'ticket_created',
    -- The chat worker: a comment closed because an agent's reply was posted.
    'agent_reply'
  ));

COMMENT ON COLUMN public.conversation_status_events.source IS
  'Which writer recorded it: dashboard = the Resolve button; idle_timeout / idle_cron = the chat worker''s timers; csat_rating = a rating reply closing the loop; escalation / agent_timeout = the AgentDispatcher DO; ticket_created = the chat worker closing a chat whose follow-up moved to a support ticket; agent_reply = a comment closed automatically once an agent''s public reply was posted; backfill = reconstructed by an earlier migration.';
