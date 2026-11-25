-- ════════════════════════════════════════════════════════════════════════
-- ReplyCleverly — Offers/Upsells: first-class UPSELL doc_tag (run in Supabase)
-- Safe / idempotent. Splits the single PROMO tag into PROMO (offer) + UPSELL,
-- and sets extracted_content_type to 'offer'/'upsell' for classification.
--
-- IMPORTANT: apply STEP 1 on its own first (commit), THEN STEP 2. Postgres
-- forbids using a newly-added enum value in the same transaction that adds it.
-- ════════════════════════════════════════════════════════════════════════

-- STEP 1 — extend the enum (apply and commit before STEP 2) -----------------
ALTER TYPE public.knowledge_doc_tag ADD VALUE IF NOT EXISTS 'UPSELL';

-- STEP 2 — backfill existing rows (run AFTER step 1 has committed) -----------
-- 2a. Every current PROMO row is an offer for classification purposes.
UPDATE public.knowledge_document_chunks
SET extracted_content_type = 'offer'
WHERE doc_tag = 'PROMO';

-- 2b. Promote rows that were tagged as upsells (offer.type = 'upsell') to the
--     new UPSELL doc_tag and mirror the classification.
UPDATE public.knowledge_document_chunks
SET doc_tag = 'UPSELL',
    extracted_content_type = 'upsell'
WHERE doc_tag = 'PROMO'
  AND offer->>'type' = 'upsell';
