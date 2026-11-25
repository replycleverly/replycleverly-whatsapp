-- ════════════════════════════════════════════════════════════════════════
-- ReplyCleverly — FAQ document uploads: first-class FAQ_FILE doc_tag
-- (run in Supabase). Safe / idempotent. Splits the single FAQ tag into FAQ
-- (manual Q&A pairs) + FAQ_FILE (uploaded documents whose Q&A is extracted
-- server-side), and sets extracted_content_type to 'faq' so the extracted
-- content is always classified/served like manual FAQs.
--
-- IMPORTANT: apply STEP 1 on its own first (commit), THEN STEP 2. Postgres
-- forbids using a newly-added enum value in the same transaction that adds it.
-- ════════════════════════════════════════════════════════════════════════

-- STEP 1 — extend the enum (apply and commit before STEP 2) -----------------
ALTER TYPE public.knowledge_doc_tag ADD VALUE IF NOT EXISTS 'FAQ_FILE';

-- STEP 2 — backfill existing rows (run AFTER step 1 has committed) -----------

-- 2a. FAQ document uploads are the FAQ SOURCE rows that carry a file (file_path
--     set, file_ref_id NULL). Manual Q&A entries have no file, so they stay FAQ.
--     Promote the documents to FAQ_FILE and classify their content as 'faq'.
UPDATE public.knowledge_document_chunks
SET doc_tag = 'FAQ_FILE',
    extracted_content_type = 'faq'
WHERE doc_tag = 'FAQ'
  AND file_path IS NOT NULL
  AND file_ref_id IS NULL;

-- 2b. The extracted Q&A chunk rows of those documents (file_ref_id → a now
--     FAQ_FILE source) are always FAQ content too — mirror the tag and force
--     their content type to 'faq'.
UPDATE public.knowledge_document_chunks AS chunk
SET doc_tag = 'FAQ_FILE',
    extracted_content_type = 'faq'
FROM public.knowledge_document_chunks AS source
WHERE chunk.file_ref_id = source.id
  AND source.doc_tag = 'FAQ_FILE';
