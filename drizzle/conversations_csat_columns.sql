-- Conversation CSAT promoted out of metadata into real columns (2026-08-14).
--
-- The in-chat CSAT state used to live in conversations.metadata:
--   metadata.csatPending     : true while a request was awaiting a reply
--   metadata.csatRequestedAt : ISO timestamp the request was sent
--   metadata.csat            : { rating: 1-5, at: ISO }
--
-- Every read of it (the CSAT report, the Conversations Statistics report, the
-- inbox contact card) had to pull whole jsonb documents and unpack them in JS,
-- so a rating could never be aggregated, filtered or indexed in Postgres. These
-- three columns replace the whole contract:
--
--   csat_requested_at : the request was sent (NULL = never asked)
--   csat_rating       : the captured 1-5 score (NULL = not rated)
--   csat_rated_at     : when that score came in
--
-- Derived states, no separate flag column needed:
--   pending  = csat_requested_at IS NOT NULL AND csat_rating IS NULL
--   handled  = csat_requested_at IS NOT NULL OR  csat_rating IS NOT NULL
--
-- Same shape the tickets table already uses (drizzle/tickets_csat.sql), minus
-- csat_status/csat_token: conversation CSAT is asked in-chat, not emailed, so
-- there is no token to match and no status the two timestamps don't already say.
--
-- DEPLOY ORDER: apply this file BEFORE shipping the dashboard + chat worker
-- (workers/rc-widget-websocket) that write these columns. The old metadata keys
-- are backfilled below and deliberately left in place; drop them with
-- drizzle/conversations_csat_metadata_cleanup.sql once both are live.

-- ── Columns ────────────────────────────────────────────────────────────────
ALTER TABLE public.conversations
  ADD COLUMN IF NOT EXISTS csat_requested_at timestamptz,
  ADD COLUMN IF NOT EXISTS csat_rating       smallint,
  ADD COLUMN IF NOT EXISTS csat_rated_at     timestamptz;

-- Ratings are always 1-5 when present.
ALTER TABLE public.conversations
  DROP CONSTRAINT IF EXISTS conversations_csat_rating_range;
ALTER TABLE public.conversations
  ADD CONSTRAINT conversations_csat_rating_range
  CHECK (csat_rating IS NULL OR (csat_rating BETWEEN 1 AND 5));

-- ── Backfill from metadata ─────────────────────────────────────────────────
-- Captured ratings. metadata.csat.at is the rating timestamp; fall back to
-- updated_at for rows written before that key existed.
UPDATE public.conversations
SET
  csat_rating = (metadata #>> '{csat,rating}')::smallint,
  csat_rated_at = COALESCE(
    NULLIF(metadata #>> '{csat,at}', '')::timestamptz,
    updated_at,
    created_at
  )
WHERE csat_rating IS NULL
  AND jsonb_typeof(metadata -> 'csat') = 'object'
  AND (metadata #>> '{csat,rating}') ~ '^[1-5]$';

-- Requests that were sent. Covers both the rated rows above and the ones still
-- awaiting a reply (csatPending), which is why csatRequestedAt is read on its
-- own: a request is "sent" whether or not a rating ever came back.
UPDATE public.conversations
SET csat_requested_at = COALESCE(
  NULLIF(metadata ->> 'csatRequestedAt', '')::timestamptz,
  csat_rated_at,
  updated_at,
  created_at
)
WHERE csat_requested_at IS NULL
  AND (
    metadata ? 'csatRequestedAt'
    OR (metadata ->> 'csatPending') = 'true'
    OR csat_rating IS NOT NULL
  );

-- ── Indexes ────────────────────────────────────────────────────────────────
-- The CSAT + Conversations Statistics reports aggregate rated rows per team.
CREATE INDEX IF NOT EXISTS idx_conversations_team_csat_rating
  ON public.conversations (team_id, csat_rating)
  WHERE csat_rating IS NOT NULL;

-- "Asked but never answered" scans (follow-up, reporting on response rate).
CREATE INDEX IF NOT EXISTS idx_conversations_csat_pending
  ON public.conversations (team_id, csat_requested_at)
  WHERE csat_requested_at IS NOT NULL AND csat_rating IS NULL;
