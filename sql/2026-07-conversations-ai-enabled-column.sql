-- Per-conversation AI custody: promote metadata.aiEnabled out of the JSONB into
-- a first-class column so the inbox views can filter on it in SQL (indexable),
-- and so a label write can no longer clobber the AI toggle — both used to be
-- read-modify-write against the same `metadata` blob.
--
-- NOT NULL DEFAULT true encodes the old fail-open rule ("missing metadata means
-- the AI is answering") in the schema instead of in matching guards across the
-- dashboard and the chat worker.
--
-- Idempotent: safe to re-run.

ALTER TABLE conversations
  ADD COLUMN IF NOT EXISTS ai_enabled boolean NOT NULL DEFAULT true;

-- Backfill: only an explicit false ever disabled the AI.
UPDATE conversations
SET ai_enabled = false
WHERE metadata ->> 'aiEnabled' = 'false'
  AND ai_enabled = true;

-- The inbox splits Mine / AI Handled / Unassigned on these four columns, and
-- every unclaimed conversation is scanned on each Conversations page load.
CREATE INDEX IF NOT EXISTS idx_conversations_team_queue
  ON conversations (team_id, status, assignment_status, ai_enabled)
  WHERE assigned_agent_id IS NULL;

-- Drop the now-duplicated key from the JSONB so the column is the single source
-- of truth. Kept commented — run only once the dashboard AND the chat worker
-- deploys that stop reading metadata.aiEnabled are both live, to avoid a window
-- where an old reader sees the key missing and falls open to "AI on" for a
-- conversation a human had taken over.
--
-- UPDATE conversations
-- SET metadata = metadata - 'aiEnabled'
-- WHERE metadata ? 'aiEnabled';
