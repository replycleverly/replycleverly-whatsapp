-- Knowledge upload consolidation (applied to the primary Supabase project on
-- 2026-07-10 via MCP migration `drop_uploaded_knowledge_files`; run manually
-- on other environments).
--
-- The SOURCE knowledge_document_chunks row (created synchronously at upload
-- time) is now the single upload anchor: the Cloud Run pipeline reads/updates
-- it directly, and its extracted chunk rows point back via file_ref_id
-- (self-reference, no FK). The uploaded_knowledge_files mirror stored the
-- same data twice and anchored a second pipeline — gone.
DO $$
DECLARE
  fk record;
BEGIN
  FOR fk IN
    SELECT conname
    FROM pg_constraint
    WHERE conrelid = 'public.knowledge_document_chunks'::regclass
      AND contype = 'f'
      AND confrelid = 'public.uploaded_knowledge_files'::regclass
  LOOP
    EXECUTE format('ALTER TABLE public.knowledge_document_chunks DROP CONSTRAINT %I', fk.conname);
  END LOOP;
END $$;

DROP TABLE IF EXISTS public.uploaded_knowledge_files;
