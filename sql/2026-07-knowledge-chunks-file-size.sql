-- Top-level file size for pooled storage metering (applied to the primary
-- Supabase project on 2026-07-10 via MCP migration
-- `knowledge_chunks_file_size_bytes`; run manually on other environments).
--
-- Replaces summing the file_meta jsonb in application code with a plain SQL
-- SUM over an integer column. Backfilled from the known jsonb keys
-- (size / fileSize / bytes). The covering index makes the per-page-render
-- quota query an index-only scan.
ALTER TABLE public.knowledge_document_chunks
  ADD COLUMN IF NOT EXISTS file_size_bytes bigint NOT NULL DEFAULT 0;

UPDATE public.knowledge_document_chunks
SET file_size_bytes = COALESCE(
  CASE WHEN file_meta->>'size'     ~ '^[0-9]+(\.[0-9]+)?$' THEN floor((file_meta->>'size')::numeric)::bigint END,
  CASE WHEN file_meta->>'fileSize' ~ '^[0-9]+(\.[0-9]+)?$' THEN floor((file_meta->>'fileSize')::numeric)::bigint END,
  CASE WHEN file_meta->>'bytes'    ~ '^[0-9]+(\.[0-9]+)?$' THEN floor((file_meta->>'bytes')::numeric)::bigint END,
  0
)
WHERE file_meta IS NOT NULL AND file_size_bytes = 0;

CREATE INDEX IF NOT EXISTS idx_knowledge_chunks_team_deleted_size
  ON public.knowledge_document_chunks (team_id, is_deleted) INCLUDE (file_size_bytes);
