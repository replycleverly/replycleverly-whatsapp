-- ReplyCleverly — knowledge_document_chunks.last_indexed_at
--
-- Records when a row's content was last (re)built by the indexing pipeline, so
-- the Knowledge Base can show "Last indexed …" next to a crawled URL. This
-- matters most for REFLINK anchors: rc-knowledge-link-refresh re-crawls every
-- live link daily (see lib/knowledge/reflink-refresh.ts), and until now nothing
-- recorded that a re-crawl had happened — `job_completed_at` kept showing the
-- FIRST crawl and `updated_at` stayed NULL, so a link that had not refreshed in
-- weeks was indistinguishable from one refreshed this morning.
--
-- Why a trigger rather than application code: the crawl/extract runs on the
-- Cloud Run knowledge-doc-handler (a separate service), and it is that service
-- — not the dashboard — that flips a row to SUCCESS when the work finishes.
-- Stamping in the database means every writer gets it for free, including the
-- R2-event file pipeline and any future one, and it can never drift from the
-- status it describes.
--
-- Stamped on the SUCCESS transition, never on trigger/hand-off: a re-crawl that
-- fails must leave the previous timestamp intact rather than claim a refresh
-- that did not happen.

ALTER TABLE public.knowledge_document_chunks
  ADD COLUMN IF NOT EXISTS last_indexed_at timestamptz;

COMMENT ON COLUMN public.knowledge_document_chunks.last_indexed_at IS
  'When the indexing pipeline last completed this row successfully. Set by trg_knowledge_chunks_last_indexed_at on each transition into job_status = SUCCESS; unlike job_completed_at it advances on every re-crawl.';

CREATE OR REPLACE FUNCTION public.knowledge_chunks_stamp_last_indexed_at()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  -- Only a transition INTO SUCCESS counts. On UPDATE, a row already SUCCESS
  -- that is re-saved for an unrelated reason (e.g. is_active toggled) keeps its
  -- existing timestamp.
  IF NEW.job_status = 'SUCCESS'::public.status_enum
     AND (TG_OP = 'INSERT' OR OLD.job_status IS DISTINCT FROM 'SUCCESS'::public.status_enum)
  THEN
    NEW.last_indexed_at = now();
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_knowledge_chunks_last_indexed_at
  ON public.knowledge_document_chunks;

CREATE TRIGGER trg_knowledge_chunks_last_indexed_at
  BEFORE INSERT OR UPDATE OF job_status
  ON public.knowledge_document_chunks
  FOR EACH ROW
  EXECUTE FUNCTION public.knowledge_chunks_stamp_last_indexed_at();

-- Backfill: the best evidence we have for already-indexed rows is the single
-- completion we did record. Rows that never completed stay NULL and the UI
-- shows nothing rather than inventing a date.
UPDATE public.knowledge_document_chunks
SET last_indexed_at = job_completed_at
WHERE last_indexed_at IS NULL
  AND job_status = 'SUCCESS'::public.status_enum
  AND job_completed_at IS NOT NULL;
