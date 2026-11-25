-- Knowledge retrieval: make the keyword leg usable and add an image-only vector search.
--
-- 1. keyword_search_knowledge_chunks matched with websearch_to_tsquery, which ANDs
--    every word. A natural question ("can you tell me more about your services?")
--    needs a row containing all eight words, so the leg returned nothing on every
--    turn. It now ORs the meaningful words (filler dropped) and ts_rank orders rows
--    by how many of them they carry. Signature and return type are unchanged.
-- 2. match_knowledge_media_chunks: the same cosine search restricted to rows that
--    carry an image, so a picture no longer has to out-rank every text row to reach
--    the chat worker's reserved media slot.
--
-- Deploy ordering: the DB migration lands BEFORE the worker that calls
-- match_knowledge_media_chunks (the worker degrades to no media search if the
-- function is missing, but will log an error until then). Function 1 is a drop-in.

create or replace function public.keyword_search_knowledge_chunks(
  p_team_id uuid,
  p_query text,
  p_match_count integer default 20
)
returns table(
  id uuid,
  content text,
  cta_url text,
  image_url text,
  extracted_content_type text,
  doc_tag text,
  rank double precision
)
language sql
stable
as $function$
  WITH q AS (
    SELECT to_tsquery('simple', string_agg(quote_literal(t.w), ' | ')) AS tsq
    FROM (
      -- Arabic writes the definite article and one-letter conjunctions/prepositions
      -- ("ال", "وال", "بال", "لل"...) onto the noun, and the 'simple' config keeps
      -- them, so "الخدمات" never equals "خدمات". Each Arabic word is searched as
      -- typed, without its prefix, and with a bare "ال" — whichever form the
      -- stored text used then matches. Non-Arabic words pass through untouched.
      SELECT DISTINCT v AS w
      FROM (
        SELECT b.w, regexp_replace(b.w, '^(وال|بال|كال|فال|لل|ال)', '') AS s
        FROM (
      SELECT DISTINCT w
      FROM regexp_split_to_table(lower(p_query), '[\s[:punct:]]+') AS w
      WHERE char_length(w) >= 3
        AND w <> ALL (ARRAY[
          'the','and','for','you','your','yours','are','was','were','can','could',
          'would','should','will','shall','may','might','must','has','have','had',
          'does','did','not','but','with','about','tell','more','some','any','all',
          'this','that','these','those','there','here','what','when','where','which',
          'who','whom','how','why','from','into','out','off','over','than','then',
          'also','just','please','thanks','thank','yes','its','our','ours','their',
          'they','them','him','her','his','she','let','get','got','want','need',
          'know','like','give','show','see','ask','hey','hello',
          -- Arabic filler (2-letter words such as في / من / هل / عن are already
          -- dropped by the length rule above).
          'على','إلى','الى','هذا','هذه','ذلك','تلك','هؤلاء','كيف','ماذا','لماذا',
          'متى','أين','اين','ممكن','يمكن','يمكنني','انا','أنا','انت','أنت','أنتم',
          'نحن','لدي','لدى','عندي','عندكم','لديكم','عندك','بخصوص','حول','كذلك',
          'أيضا','ايضا','اريد','أريد','اود','أود','ابغى','أبغى','ابي','أبي','عايز',
          'اعطني','أعطني','اخبرني','أخبرني','قل','لكن','ثم','كان','يكون','مرحبا',
          'السلام','عليكم','شكرا','لطفا','من','فضلك','اي','أي','ايش','وش','شو'
        ])
        ) b
      ) x,
      LATERAL unnest(
        CASE WHEN x.w ~ '[ء-ي]' AND char_length(x.s) >= 3
             THEN ARRAY[x.w, x.s, 'ال' || x.s]
             ELSE ARRAY[x.w] END
      ) AS v
    ) t
  )
  SELECT
    kdc.id,
    kdc.content,
    kdc.cta_url,
    kdc.image_url,
    kdc.extracted_content_type,
    kdc.doc_tag::text AS doc_tag,
    ts_rank(kdc.content_tsv, q.tsq) AS rank
  FROM knowledge_document_chunks kdc, q
  WHERE
    kdc.team_id = p_team_id
    AND kdc.is_active = true
    AND kdc.is_deleted = false
    AND kdc.approval_status = 'APPROVED'
    -- Platform switch (20260910000000); false = taken off the air by an operator.
    AND kdc.is_admin_approved = true
    -- Validity window (offers/promos); null bounds are open.
    AND (kdc.start_date IS NULL OR kdc.start_date <= current_date)
    AND (kdc.end_date IS NULL OR kdc.end_date >= current_date)
    -- Index-backed match against the stored tsvector (uses the GIN index). A
    -- question made only of filler yields a NULL query, which matches nothing.
    AND kdc.content_tsv @@ q.tsq
  ORDER BY rank DESC
  LIMIT p_match_count;
$function$;

create or replace function public.match_knowledge_media_chunks(
  p_team_id uuid,
  p_embedding extensions.vector,
  p_threshold double precision,
  p_match_count integer
)
returns table(
  id uuid,
  content text,
  cta_url text,
  image_url text,
  extracted_content_type text,
  doc_tag text,
  similarity double precision
)
language sql
stable
as $function$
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
    AND kdc.is_admin_approved = true
    AND kdc.embedding IS NOT NULL
    AND kdc.image_url IS NOT NULL
    AND (kdc.start_date IS NULL OR kdc.start_date <= current_date)
    AND (kdc.end_date IS NULL OR kdc.end_date >= current_date)
    AND 1 - (kdc.embedding <=> p_embedding) > p_threshold
  ORDER BY kdc.embedding <=> p_embedding
  LIMIT p_match_count;
$function$;

alter function public.match_knowledge_media_chunks(uuid, extensions.vector, double precision, integer)
  set search_path = public, extensions;

revoke execute on function public.match_knowledge_media_chunks(uuid, extensions.vector, double precision, integer)
  from PUBLIC, anon, authenticated;
