-- ════════════════════════════════════════════════════════════════════════
-- ReplyCleverly — knowledge_document_chunks.extracted_content_type:
-- change the column DEFAULT from 'general' to 'faq' and retire the 'general'
-- label entirely (run in Supabase). Idempotent — re-running is a no-op.
--
-- Why: 'general' was a dead-end label. The answer engine treats the turn's
-- content_type as a retrieval HINT (workers/rc-widget-websocket/utils/
-- answer-engine.ts), and the classifier prompt tells the model that 'faq'
-- covers everyday customer questions while 'general' is a last resort — so
-- rows that fell through to the default were classified into the one bucket
-- the model is told to avoid picking. 'faq' is the honest default for
-- unclassified customer-facing knowledge.
--
-- The default applies only to INSERTs that omit the column: the SOURCE row
-- written for a generic file/link upload (lib/knowledge/mutations.ts) before
-- the Cloud Run pipeline rewrites it. Explicit writers are unaffected.
-- ════════════════════════════════════════════════════════════════════════

ALTER TABLE public.knowledge_document_chunks
  ALTER COLUMN extracted_content_type SET DEFAULT 'faq';

-- Backfill — move every existing 'general' row to 'faq' so the label is gone
-- from the vocabulary. The widget builds its allowed-content-type list with a
-- SELECT DISTINCT over this column (workers/rc-widget-websocket/utils/
-- knowledge-content-types.ts), so leaving legacy rows behind would keep
-- offering the classifier a value the prompt no longer explains.
--
-- Soft-deleted rows are included deliberately: skipping them would let
-- 'general' reappear the moment such a row is restored.
--
-- updated_at is intentionally NOT bumped — the content did not change, only
-- its classification, and the knowledge UI surfaces updated_at as an edit time.
UPDATE public.knowledge_document_chunks
   SET extracted_content_type = 'faq'
 WHERE extracted_content_type = 'general';

-- Verify: both counts must be 0 after the statements above.
--   SELECT count(*) FILTER (WHERE extracted_content_type = 'general') AS general_rows
--     FROM public.knowledge_document_chunks;
--   SELECT count(*) AS general_defaults
--     FROM information_schema.columns
--    WHERE table_schema = 'public'
--      AND table_name = 'knowledge_document_chunks'
--      AND column_name = 'extracted_content_type'
--      AND column_default LIKE '%general%';
