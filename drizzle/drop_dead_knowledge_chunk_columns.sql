-- Drops the truly-dead knowledge_document_chunks columns. Applied to the dev
-- project on 2026-07-23 (migration `drop_dead_knowledge_chunk_columns`); run
-- on staging/production too.
--
--   • gemini_file_uri — never written or read by any code path (dashboard,
--     widget worker, Cloud Run handler).
--   • approved_at / approved_by — the human-review flow implied by the
--     WAITING/REJECTED approval statuses was never built; every write path
--     sets approval_status directly and nothing records a reviewer. Both were
--     NULL on every row.

alter table public.knowledge_document_chunks
  drop column if exists gemini_file_uri,
  drop column if exists approved_at,
  drop column if exists approved_by;
