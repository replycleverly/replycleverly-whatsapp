-- conversations.kind — what sort of conversation this is: an ordinary chat
-- ('message'), a public comment thread on a post ('comment'), or an Instagram
-- story reply / mention ('story').
--
-- Comments and stories are answered by a person, never the AI, and live in their
-- own inbox view ("Comments & Stories"). They used to be recognised only by the
-- shape of metadata.threadRef ('comment:…' / 'story:…'); a real column lets the
-- inbox views, counts and reports filter on it with an index and keeps a label
-- or metadata write from clobbering it.
--
-- Deploy ordering: this lands BEFORE the chat worker and dashboard that read and
-- write `kind` (a worker inserting the column before it exists would fail every
-- new channel conversation). Old code ignores the column, so it is safe to land
-- first.
--
-- The backfill derives the kind from threadRef, the only trace older rows carry.
-- Story threads only exist from the release that introduced the 'story:' prefix,
-- so older story replies stay 'message'. Idempotent: ADD COLUMN IF NOT EXISTS,
-- a guarded constraint, and backfills that only touch rows still on 'message'.
ALTER TABLE public.conversations
  ADD COLUMN IF NOT EXISTS kind text NOT NULL DEFAULT 'message';

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'conversations_kind_check'
      AND conrelid = 'public.conversations'::regclass
  ) THEN
    ALTER TABLE public.conversations
      ADD CONSTRAINT conversations_kind_check
      CHECK (kind IN ('message', 'comment', 'story'));
  END IF;
END
$$;

UPDATE public.conversations
SET kind = 'comment'
WHERE kind = 'message'
  AND metadata->>'threadRef' LIKE 'comment:%';

UPDATE public.conversations
SET kind = 'story'
WHERE kind = 'message'
  AND metadata->>'threadRef' LIKE 'story:%';

COMMENT ON COLUMN public.conversations.kind IS
  'message (a chat) | comment (public comment thread on a post) | story (Instagram story reply or mention). Comment and story conversations are manual-reply only and listed under Comments & Stories in the inbox.';

-- The inbox filters a team''s conversations by kind; chats are the overwhelming
-- majority, so index only the minority the Comments & Stories view reads.
CREATE INDEX IF NOT EXISTS idx_conversations_team_social
  ON public.conversations (team_id, status, created_at DESC)
  WHERE kind <> 'message';
