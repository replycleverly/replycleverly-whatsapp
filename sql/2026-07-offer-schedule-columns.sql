-- Offer/upsell scheduling: promote the start/end dates out of the `offer`
-- JSONB into first-class columns so the answer engine and the widget worker can
-- filter the active window in SQL (and enforce start_date, which the JS-only
-- expiry check never did). Metadata (heading, sub-heading, terms, ctaLabel,
-- type, price) stays inside the `offer` JSONB.
--
-- Idempotent: safe to re-run.

ALTER TABLE knowledge_document_chunks
  ADD COLUMN IF NOT EXISTS start_date date,
  ADD COLUMN IF NOT EXISTS end_date date;

-- Backfill existing PROMO rows from the offer JSONB (YYYY-MM-DD strings).
-- NULLIF guards blank strings; only touch rows not yet backfilled.
UPDATE knowledge_document_chunks
SET
  start_date = NULLIF(offer->>'startDate', '')::date,
  end_date   = NULLIF(offer->>'endDate', '')::date
WHERE doc_tag = 'PROMO'
  AND offer IS NOT NULL
  AND (start_date IS NULL AND end_date IS NULL);

-- Optional: drop the now-duplicated dates from the JSONB so the columns are the
-- single source of truth. Kept commented — run only after the app deploy that
-- stops reading offer->>'startDate'/'endDate' is live, to avoid a window where
-- old code reads the JSONB and finds it missing.
-- UPDATE knowledge_document_chunks
-- SET offer = (offer - 'startDate' - 'endDate')
-- WHERE doc_tag = 'PROMO' AND offer IS NOT NULL;

-- Partial index for the active-offer lookup (team_id + end_date, PROMO only).
CREATE INDEX IF NOT EXISTS knowledge_document_chunks_promo_end_date_idx
  ON knowledge_document_chunks (team_id, end_date)
  WHERE doc_tag = 'PROMO';
