-- Knowledge embeddings: migrate to Cloudflare Workers AI bge-m3 (1024-dim).
--
-- WHY: chunk + query embeddings move from Gemini `gemini-embedding-2` (768-dim)
-- to Cloudflare Workers AI `@cf/baai/bge-m3` (1024-dim, multilingual — notably
-- better Arabic recall). The model change also changes the vector space, so
-- every existing vector is invalid and MUST be discarded, not reused. Ingest
-- embedding now runs on the rc-knowledge-embedder worker; queries embed with the
-- same model in rc-widget-websocket. Cloud Run no longer embeds.
--
-- WHAT THIS DOES:
--   1. Drops the old partial HNSW index (bound to the 768-dim column).
--   2. Replaces knowledge_document_chunks.embedding: DROP the vector(768) column
--      and ADD a fresh vector(1024) column of the same name. Every old (768-dim,
--      wrong-model) vector is discarded — a 768 vector cannot be cast to 1024,
--      and mixing spaces would corrupt search, so none are worth keeping.
--   3. Recreates the partial HNSW index for the new column.
--
-- WHY DROP+ADD INSTEAD OF ALTER COLUMN ... TYPE: since every value is being
-- thrown away anyway, an in-place retype is pure downside. ALTER COLUMN TYPE
-- forces a full table rewrite under ACCESS EXCLUSIVE (blocks reads AND writes,
-- transiently ~doubles the table on disk). DROP COLUMN + ADD COLUMN is
-- metadata-only and near-instant here: the column is nullable with no default,
-- so ADD is O(1) on PG11+, and the HNSW index is already dropped in step 1. The
-- new column lands at the end of the row, which nothing depends on.
--
-- match_knowledge_chunks takes a generic `extensions.vector` and uses the
-- quoted-body LANGUAGE sql form (late-bound), so dropping the column does not
-- break the function and its signature is unaffected — no RPC change is needed.
--
-- AFTER THIS RUNS: approved chunks have embedding IS NULL and are keyword-only
-- (hybrid search still returns them via the keyword leg) until the embedder
-- worker fills their bge-m3 vector. New uploads are embedded at ingest. There is
-- deliberately no bulk backfill — existing rows re-embed as they are reprocessed.
--
-- ────────────────────────────────────────────────────────────────────────────
-- ⚠️ PRODUCTION: the DROP/ADD in step 2 is metadata-only and safe on the large
-- prod table. The real hazard is the plain CREATE INDEX at the bottom: it locks
-- writes to knowledge_document_chunks for the build and emits WAL (→ transient
-- replica lag). On prod, DON'T run the plain form. Instead, OFF-PEAK, after the
-- DROP/ADD, build the index CONCURRENTLY on its own (it cannot run inside a
-- transaction), optionally after raising memory:
--
--     SET maintenance_work_mem = '2GB';
--     CREATE INDEX CONCURRENTLY IF NOT EXISTS knowledge_document_chunks_embedding_hnsw
--       ON public.knowledge_document_chunks
--       USING hnsw (embedding extensions.vector_cosine_ops)
--       WHERE is_active AND NOT is_deleted AND approval_status = 'APPROVED';
--
-- In development the table is small, so the plain (transaction-safe) form is
-- fine.
-- ────────────────────────────────────────────────────────────────────────────

-- 1. Drop the index that is bound to the old 768-dim column.
DROP INDEX IF EXISTS public.knowledge_document_chunks_embedding_hnsw;

-- 2. Replace the column: drop the old 768-dim column and re-add it at 1024 dims,
--    discarding every old (768-dim, wrong-model) vector. Metadata-only — no
--    table rewrite (see note above).
ALTER TABLE public.knowledge_document_chunks
  DROP COLUMN embedding;
ALTER TABLE public.knowledge_document_chunks
  ADD COLUMN embedding extensions.vector(1024);

-- 3. Recreate the partial HNSW index for the new column (dev form; see prod note).
CREATE INDEX IF NOT EXISTS knowledge_document_chunks_embedding_hnsw
  ON public.knowledge_document_chunks
  USING hnsw (embedding extensions.vector_cosine_ops)
  WHERE is_active AND NOT is_deleted AND approval_status = 'APPROVED';
