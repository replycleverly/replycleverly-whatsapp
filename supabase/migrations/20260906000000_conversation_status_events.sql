-- conversation_status_events — the conversation lifecycle log behind the
-- in-thread "Resolved on …" / "Reopened on …" markers.
--
-- WHY A TABLE
-- conversations carries only the CURRENT status; nothing records when it
-- changed or how often. The inbox thread needs the opposite: every close (and
-- every reopen) in chronological order, interleaved with the messages, so an
-- agent scrolling a long chat can see where each round of the conversation
-- ended. One row per transition is the only shape that survives a second cycle
-- — a `resolved_at` column would be overwritten by the next close, and an array
-- in conversations.metadata would race between the four writers below (and
-- metadata is what this schema has been moving away from, see the CSAT columns).
--
-- WHO WRITES IT (all four status='resolved' writers must, or the marker is
-- missing for most conversations):
--   * dashboard Resolve button        source='dashboard'   (lib/conversations/resolve.ts)
--   * AI-only idle close              source='idle_timeout' (workers/rc-widget-websocket/utils/supabase.ts)
--   * CSAT rating reply               source='csat_rating'  (workers/rc-widget-websocket/src/chat-room.ts)
--   * 7-day idle sweep (worker cron)  source='idle_cron'    (workers/rc-widget-websocket/src/index.ts)
-- Each writer records an event only when the row ACTUALLY changed status, so a
-- resolve landing on an already-resolved conversation adds no second marker.
--
-- 'reopened' has no writer yet: a resolved conversation is terminal today (a
-- customer reply opens a NEW conversation — utils/supabase.ts), and the
-- snoozed→open wake is not a reopen anyone sees. The status is part of the
-- contract so that whichever path reintroduces reopening records it and the
-- thread renders the cycles without further changes.
--
-- DEPLOY ORDERING: this lands BEFORE the dashboard and worker builds that write
-- to it — they INSERT into a table that must already exist. Nothing reads the
-- table before then, so it is safe on its own.

CREATE TABLE IF NOT EXISTS public.conversation_status_events (
  id uuid PRIMARY KEY DEFAULT public.uuid_generate_v7(),
  conversation_id uuid NOT NULL
    REFERENCES public.conversations (id) ON DELETE CASCADE,
  status text NOT NULL,
  -- Who closed it: the acting user_profile for a dashboard resolve, NULL when
  -- the worker did it on a timer or off a customer's rating reply.
  actor_id uuid REFERENCES public.user_profile (id) ON DELETE SET NULL,
  source text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT conversation_status_events_status_check
    CHECK (status IN ('resolved', 'reopened')),
  CONSTRAINT conversation_status_events_source_check
    CHECK (source IN ('dashboard', 'idle_timeout', 'csat_rating', 'idle_cron', 'backfill'))
);

COMMENT ON TABLE public.conversation_status_events IS
  'One row per conversation close/reopen, in order. Renders as the in-thread "Resolved on …" marker; conversations.status stays the current-state column.';
COMMENT ON COLUMN public.conversation_status_events.source IS
  'Which writer recorded it: dashboard = the Resolve button; idle_timeout / idle_cron = the chat worker''s timers; csat_rating = a rating reply closing the loop; backfill = reconstructed by this migration.';
COMMENT ON COLUMN public.conversation_status_events.actor_id IS
  'The agent who resolved it, when a person did. NULL for every worker-driven close.';

-- The thread loads events for the ~30 conversations in view and renders them in
-- time order, which is exactly this index.
CREATE INDEX IF NOT EXISTS idx_conversation_status_events_conversation
  ON public.conversation_status_events (conversation_id, created_at);

-- Match the 62 baseline tables: RLS on, no policies. Default privileges in this
-- schema GRANT ALL on new tables to anon/authenticated, so without this the
-- table would be readable through PostgREST with the publishable key. The
-- dashboard (direct Postgres) and the worker (service key) both bypass RLS.
ALTER TABLE public.conversation_status_events ENABLE ROW LEVEL SECURITY;

-- ---------- backfill --------------------------------------------------------
-- Conversations resolved before this table existed would show no marker at all,
-- which reads as a bug on the inbox's entire "Resolved" filter. Reconstruct one
-- event each from COALESCE(updated_at, created_at): resolving is the last write
-- a conversation normally takes, so that instant is the resolve time for all but
-- the rows that were touched again afterwards. source='backfill' keeps the
-- approximation identifiable — no genuine event is ever recorded with it.
--
-- Idempotent: NOT EXISTS means a re-run adds nothing, and conversations that
-- have since recorded a real event are skipped.
INSERT INTO public.conversation_status_events (conversation_id, status, source, created_at)
SELECT c.id, 'resolved', 'backfill', COALESCE(c.updated_at, c.created_at)
  FROM public.conversations c
 WHERE c.status = 'resolved'
   AND NOT EXISTS (
         SELECT 1
           FROM public.conversation_status_events e
          WHERE e.conversation_id = c.id
       );
