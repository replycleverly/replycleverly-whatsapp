-- conversations.thread_ref — the channel thread a conversation belongs to — and a
-- unique index so a thread has at most one OPEN conversation.
--
-- thread_ref is the provider's address for the thread, whatever the channel: the
-- sender id for an Instagram / Messenger / WhatsApp DM, a Telegram chat id,
-- `comment:<top-level comment id>` for a comment thread (Instagram, Facebook,
-- TikTok, Threads), `story:<sender id>` for an Instagram story reaction. It is NULL
-- for web-widget conversations, which have no provider thread. It used to live
-- only in metadata.threadRef; a real column is what the unique index and the
-- worker's get-or-create lookup need. metadata.threadRef is still written beside
-- it for code that has not been moved over yet.
--
-- The index exists because a provider that delivers the same webhook twice at once
-- used to create two open conversations for one thread (and two contacts): both
-- workers looked for an open conversation with this thread, found none, and each
-- inserted one. The chat worker now serialises intake with an advisory lock; this
-- index is the database-level backstop for any other writer that races.
--
-- Only 'open' is covered because that is the status the worker's get-or-create
-- reuses. A resolved conversation is terminal, and a later message in the same
-- thread starts a new one.
--
-- Existing duplicates would make the index fail to build, so the oldest open
-- conversation of each thread is kept and the newer ones are resolved. Nothing is
-- deleted: their messages stay readable under Resolved. A conversation found this
-- way is a double-delivery artefact, so it normally holds one message identical to
-- the survivor's.
--
-- Deploy ordering: this lands BEFORE the chat worker that reads and writes
-- thread_ref (a worker selecting the column before it exists fails every channel
-- message). Old code ignores the column, so landing the migration first is safe.
--
-- Note: CREATE INDEX here blocks writes to public.conversations while it builds
-- (a migration runs in a transaction, so CONCURRENTLY is not an option). The
-- partial index only covers open provider-channel rows, so the build is short.
-- If the table is large, build it by hand off-peak first
-- (CREATE UNIQUE INDEX CONCURRENTLY ... with the same name and predicate); the
-- statement below is IF NOT EXISTS and then does nothing.
ALTER TABLE public.conversations
  ADD COLUMN IF NOT EXISTS thread_ref text;

COMMENT ON COLUMN public.conversations.thread_ref IS
  'The provider thread this conversation belongs to: a DM sender id, a Telegram chat id, comment:<top-level comment id> or story:<sender id>. NULL for web-widget conversations. At most one OPEN conversation per (team_id, channel, thread_ref).';

UPDATE public.conversations
SET thread_ref = metadata->>'threadRef'
WHERE thread_ref IS NULL
  AND metadata->>'threadRef' IS NOT NULL;

WITH ranked AS (
  SELECT id,
         row_number() OVER (
           PARTITION BY team_id, channel, thread_ref
           ORDER BY created_at ASC, id ASC
         ) AS rn
  FROM public.conversations
  WHERE status = 'open'
    AND thread_ref IS NOT NULL
)
UPDATE public.conversations c
SET status = 'resolved',
    updated_at = now()
FROM ranked
WHERE c.id = ranked.id
  AND ranked.rn > 1;

CREATE UNIQUE INDEX IF NOT EXISTS uq_conversations_open_thread
  ON public.conversations (team_id, channel, thread_ref)
  WHERE status = 'open' AND thread_ref IS NOT NULL;
