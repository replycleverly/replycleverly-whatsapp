-- keyword_search_knowledge_chunks — full-text (BM25-style) keyword ranking over
-- knowledge_document_chunks, the keyword half of the hybrid retriever.
--
-- The vector search (Qdrant) and this keyword search run in parallel and are
-- fused with Reciprocal Rank Fusion in the worker. Keyword search exists to
-- catch EXACT terms that embeddings blur together — "weekday" vs "weekend",
-- "AED 199", product names — where cosine similarity alone loses the
-- distinction. Uses the 'simple' text-search config (no stemming) so those
-- literal tokens match precisely.
--
-- PERFORMANCE: a STORED generated `content_tsv` column holds the pre-computed
-- tsvector (built once at write time), and a GIN index on it makes matching an
-- index lookup instead of a per-query sequential scan. The function queries the
-- stored column, so it stays fast as knowledge bases grow.
--
-- DEPLOY: apply to each environment's Postgres. The worker calls this via
-- supabase.rpc('keyword_search_knowledge_chunks', ...); until it exists the
-- keyword leg simply returns nothing and hybrid degrades to vector-only, so
-- applying it is safe and non-breaking in any order.
--
-- NOTE for a LARGE existing table (production): adding a STORED generated column
-- rewrites the table and takes an ACCESS EXCLUSIVE lock for the duration. On a
-- big table do it in a maintenance window, or switch to the online path — add a
-- plain `content_tsv tsvector` column, backfill in batches + a trigger, then
-- `CREATE INDEX CONCURRENTLY` (outside a transaction). In development the table
-- is small, so the straightforward generated column below is fine.

-- 1) Pre-computed searchable form of `content`, kept in sync automatically.
--    'simple' config (constant) is immutable, so it's valid in a generated column.
ALTER TABLE public.knowledge_document_chunks
  ADD COLUMN IF NOT EXISTS content_tsv tsvector
  GENERATED ALWAYS AS (to_tsvector('simple', coalesce(content, ''))) STORED;

-- 2) GIN index — the inverted index that turns "which rows contain this term?"
--    into a direct lookup.
CREATE INDEX IF NOT EXISTS knowledge_document_chunks_content_tsv_gin
  ON public.knowledge_document_chunks
  USING GIN (content_tsv);

drop function if exists public.keyword_search_knowledge_chunks(uuid, text, integer);

CREATE OR REPLACE FUNCTION public.keyword_search_knowledge_chunks(
  p_team_id uuid,
  p_query text,
  p_match_count integer DEFAULT 20
)
RETURNS TABLE(
  id uuid,
  content text,
  cta_url text,
  image_url text,
  extracted_content_type text,
  doc_tag text,
  rank double precision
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
    ts_rank(kdc.content_tsv, websearch_to_tsquery('simple', p_query)) AS rank
  FROM knowledge_document_chunks kdc
  WHERE
    kdc.team_id = p_team_id
    AND kdc.is_active = true
    AND kdc.is_deleted = false
    AND kdc.approval_status = 'APPROVED'
    -- Validity window (offers/promos); null bounds are open.
    AND (kdc.start_date IS NULL OR kdc.start_date <= current_date)
    AND (kdc.end_date IS NULL OR kdc.end_date >= current_date)
    -- Index-backed match against the stored tsvector (uses the GIN index).
    AND kdc.content_tsv @@ websearch_to_tsquery('simple', p_query)
  ORDER BY rank DESC
  LIMIT p_match_count;
$function$;
