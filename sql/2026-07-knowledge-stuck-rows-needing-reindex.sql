-- Diagnostic: find knowledge rows stuck at "Indexing" (92%) that need RE-INDEXING.
--
-- Background: the TEXT, FAQ, and REFLINK pipelines were reworked to match the
-- FILE pipeline — Gemini extracts the source into one or more summarized chunks
-- grouped by extracted_content_type, stored as CHILD rows (file_ref_id = the
-- anchor row's id). The answer widget retrieves knowledge by content type from
-- those children; it no longer relies on a vector embedding.
--
-- Rows processed by the OLD code are stuck: they sit at job_status = 'PENDING'
-- (the dashboard bar never leaves 92%) and, critically, they have NO content-type
-- children — the content lives only on the anchor row. Simply flipping their
-- job_status to 'SUCCESS' would show "Ready" with nothing for the widget to
-- retrieve, so that is NOT done here. The correct fix is to RE-INDEX each one
-- (delete + re-add in the dashboard, which re-fires the Cloud Run webhook and
-- runs the new extraction pipeline). FILE uploads were never affected.
--
-- This query lists the anchor rows that need re-indexing: PENDING, not a file
-- upload, and with no extracted children.

SELECT
  a.id,
  a.team_id,
  a.doc_tag,
  a.job_status,
  a.approval_status,
  a.content,
  a.created_at
FROM knowledge_document_chunks a
WHERE a.job_status = 'PENDING'
  AND a.file_ref_id IS NULL          -- anchor rows only (children carry file_ref_id)
  AND a.file_path IS NULL            -- exclude file uploads (handled separately)
  AND a.is_deleted = false
  AND NOT EXISTS (                   -- no extracted content-type children yet
    SELECT 1
    FROM knowledge_document_chunks c
    WHERE c.file_ref_id = a.id
      AND c.is_deleted = false
  )
ORDER BY a.created_at DESC;
