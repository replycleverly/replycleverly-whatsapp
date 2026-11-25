-- credit_usage.ref_row_id — links a token-audit row to the knowledge row the
-- tokens were spent on. Applied to the dev project on 2026-07-23 (migration
-- `add_credit_usage_ref_row_id`).
--
-- ⚠️ DEPLOY ORDER for staging/production: run this file BEFORE deploying the
-- Cloud Run knowledge-doc-handler (the new handler writes ref_row_id — the
-- insert fails if the column doesn't exist yet). Additive and harmless to the
-- old handler. Full sequence per environment:
--   1. this file
--   2. deploy Cloud Run knowledge-doc-handler + rc-widget-websocket worker
--   3. drop_dead_knowledge_chunk_columns.sql
--   4. rename_uploaded_content_drop_unused_chunk_columns.sql

alter table public.credit_usage
  add column if not exists ref_row_id uuid;

comment on column public.credit_usage.ref_row_id is
'Source row the tokens were consumed for. knowledge_extraction → knowledge_document_chunks.id of the uploaded file / crawled link anchor row. NULL for chat/review rows (they use conversation_id / review_id). No FK on purpose: generic across audit actions and survives hard deletes.';

-- Backfill existing extraction rows from the metadata JSONB the pipeline
-- already writes ({"source_doc_id": "<uuid>", ...}).
update public.credit_usage
set ref_row_id = (metadata->>'source_doc_id')::uuid
where action = 'knowledge_extraction'
  and ref_row_id is null
  and metadata->>'source_doc_id' ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$';

create index if not exists idx_credit_usage_ref_row_id
  on public.credit_usage (ref_row_id)
  where ref_row_id is not null;
