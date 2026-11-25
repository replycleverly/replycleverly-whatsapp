-- knowledge_document_chunks cleanup — applied to the dev project on 2026-07-23
-- (migration `rename_uploaded_content_drop_unused_chunk_columns`).
--
-- ⚠️ DEPLOY ORDER for staging/production: deploy the Cloud Run
-- knowledge-doc-handler AND the rc-widget-websocket worker from this repo
-- FIRST (they no longer reference these columns), THEN run this file.
-- Running it against an environment still on the old services breaks every
-- file/link indexing insert and the offers query.
--
--   • content_json → uploaded_content: holds the user-supplied structured
--     input ({title, desc, error?}); retrievable text lives in `content`.
--   • extracted_data_json / display_schema / summary_by_ai: written by
--     extraction, read by nothing (the offer-card feature uses `offer` +
--     uploaded_content instead).
--   • embed_ai_metadata: obsolete — the pipeline computes no embeddings.
--   • summary_ai_metadata is KEPT deliberately (AI token-audit trail).

alter table public.knowledge_document_chunks
  rename column content_json to uploaded_content;

-- Return shape changes (summary + display_schema removed), so drop first.
drop function if exists public.match_knowledge_chunks(uuid, extensions.vector, double precision, integer, text);

CREATE OR REPLACE FUNCTION public.match_knowledge_chunks(
  p_team_id uuid,
  p_embedding vector,
  p_threshold double precision,
  p_match_count integer,
  p_content_type text DEFAULT NULL::text
)
RETURNS TABLE(
  id uuid,
  content text,
  display_data jsonb,
  source_label text,
  similarity double precision,
  cta_url text,
  image_url text
)
LANGUAGE sql
STABLE
AS $function$
  SELECT
    kdc.id,
    kdc.content,
    kdc.display_data,
    kl.label AS source_label,
    1 - (kdc.embedding <=> p_embedding) AS similarity,
    kdc.cta_url,
    kdc.image_url
  FROM knowledge_document_chunks kdc
  LEFT JOIN knowledge_labels kl ON kl.id = kdc.source_label
  WHERE
    kdc.team_id = p_team_id
    AND kdc.is_active = true
    AND kdc.is_deleted = false
    AND kdc.approval_status = 'APPROVED'
    AND (p_content_type IS NULL OR kdc.extracted_content_type = p_content_type)
    AND 1 - (kdc.embedding <=> p_embedding) > p_threshold
  ORDER BY kdc.embedding <=> p_embedding
  LIMIT p_match_count;
$function$;

ALTER FUNCTION public.match_knowledge_chunks(uuid, extensions.vector, double precision, integer, text)
  SET search_path = public, extensions;

alter table public.knowledge_document_chunks
  drop column if exists extracted_data_json,
  drop column if exists display_schema,
  drop column if exists summary_by_ai,
  drop column if exists embed_ai_metadata;
