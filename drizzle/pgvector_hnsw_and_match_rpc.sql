-- pgvector retrieval: partial HNSW index + modernized match_knowledge_chunks.
--
-- This makes Postgres the single vector store (no Qdrant). The embedding column
-- already exists and is populated at ingest (Cloud Run + dashboard), so this
-- only adds the ANN index and upgrades the search function — no schema change
-- to the write path.
--
-- The worker runs the search on the READ REPLICA (HYPERDRIVE_READ), so the ANN
-- CPU/RAM load stays off the primary. A physical replica replicates this index
-- automatically via WAL.
--
-- ────────────────────────────────────────────────────────────────────────────
-- PARTIAL HNSW INDEX
-- We only ever search approved + active + not-deleted chunks, so the index is
-- built WITH that predicate: smaller index, faster build, less RAM, and it
-- matches the query filter exactly.
--
-- ⚠️ PRODUCTION: the plain CREATE INDEX below takes a lock that blocks writes to
-- knowledge_document_chunks for the build duration, and the build emits a lot of
-- WAL (→ transient read-replica lag). On the large prod table, DON'T run the
-- plain form. Instead, OFF-PEAK, run the CONCURRENTLY variant on its own (it
-- cannot run inside a transaction), optionally after raising memory:
--
--     SET maintenance_work_mem = '2GB';
--     CREATE INDEX CONCURRENTLY IF NOT EXISTS knowledge_document_chunks_embedding_hnsw
--       ON public.knowledge_document_chunks
--       USING hnsw (embedding extensions.vector_cosine_ops)
--       WHERE is_active AND NOT is_deleted AND approval_status = 'APPROVED';
--
-- In development the table is small, so the plain (transaction-safe) form here
-- is fine.
-- ────────────────────────────────────────────────────────────────────────────

CREATE INDEX IF NOT EXISTS knowledge_document_chunks_embedding_hnsw
  ON public.knowledge_document_chunks
  USING hnsw (embedding extensions.vector_cosine_ops)
  WHERE is_active AND NOT is_deleted AND approval_status = 'APPROVED';

-- ────────────────────────────────────────────────────────────────────────────
-- MODERNIZED match_knowledge_chunks
-- Adds: the offer/promo validity window, and doc_tag + extracted_content_type in
-- the return (the worker needs them for plan-gating and telemetry). content_type
-- stays a SOFT hint (NULL = no filter) — a wrong label must never hide a chunk.
-- ────────────────────────────────────────────────────────────────────────────

drop function if exists public.match_knowledge_chunks(uuid, extensions.vector, double precision, integer, text);

CREATE OR REPLACE FUNCTION public.match_knowledge_chunks(
  p_team_id uuid,
  p_embedding extensions.vector,
  p_threshold double precision,
  p_match_count integer,
  p_content_type text DEFAULT NULL::text
)
RETURNS TABLE(
  id uuid,
  content text,
  cta_url text,
  image_url text,
  extracted_content_type text,
  doc_tag text,
  similarity double precision
)
LANGUAGE sql
STABLE
AS $function$
  SELECT
    kdc.id,
    kdc.content,
    kdc.cta_url,
    kdc.image_url,
    kdc.extracted_content_type,
    kdc.doc_tag::text AS doc_tag,
    1 - (kdc.embedding <=> p_embedding) AS similarity
  FROM knowledge_document_chunks kdc
  WHERE
    kdc.team_id = p_team_id
    AND kdc.is_active = true
    AND kdc.is_deleted = false
    AND kdc.approval_status = 'APPROVED'
    AND kdc.embedding IS NOT NULL
    AND (p_content_type IS NULL OR kdc.extracted_content_type = p_content_type)
    -- Validity window (offers/promos); null bounds are open.
    AND (kdc.start_date IS NULL OR kdc.start_date <= current_date)
    AND (kdc.end_date IS NULL OR kdc.end_date >= current_date)
    AND 1 - (kdc.embedding <=> p_embedding) > p_threshold
  ORDER BY kdc.embedding <=> p_embedding
  LIMIT p_match_count;
$function$;

-- Preserve the search_path hardening from the original function (the <=> operator
-- lives in the extensions schema on Supabase; tables are referenced unqualified).
ALTER FUNCTION public.match_knowledge_chunks(uuid, extensions.vector, double precision, integer, text)
  SET search_path = public, extensions;

-- The widget worker calls this directly over Hyperdrive as the postgres role, so
-- no PostgREST (anon/authenticated) grant is required; keep it off PUBLIC.
REVOKE EXECUTE ON FUNCTION public.match_knowledge_chunks(uuid, extensions.vector, double precision, integer, text)
  FROM PUBLIC, anon, authenticated;
