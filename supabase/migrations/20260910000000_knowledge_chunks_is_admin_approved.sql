-- knowledge_document_chunks.is_admin_approved — the platform's own switch over
-- ONE knowledge item.
--
-- WHY A COLUMN AND NOT approval_status
-- approval_status describes the item's INGESTION lifecycle and its own tenant's
-- verdict (PROCESSING → WAITING → APPROVED / REJECTED / ERROR). Every write in
-- that lifecycle is made by the tenant or by the extraction pipeline: an edit,
-- a re-crawl or a re-run moves the row back through PROCESSING and out again at
-- APPROVED. A platform decision stored in the same field is therefore a
-- decision the next re-run silently reverses.
--
-- THE LIVE CONDITION IS NOW EXACTLY: approval_status = 'APPROVED'
--                                AND is_admin_approved = true.
-- approval_status is no longer used for admin-side management at all.
-- 20260909000100 added a SUSPENDED_BY_ADMIN label to that enum for this same
-- need; it is RETIRED as of this migration — nothing writes it, nothing
-- branches on it, and no row has ever held it (checked before writing this).
-- The label cannot be removed (Postgres has no DROP VALUE for an enum, and the
-- type is already live in dev/staging), so it stays as a dead label, marked
-- retired in its three mirrors: lib/db/schema.ts, cloud-run/.../constants.py,
-- and the worker literals. Nothing needs to be backfilled or migrated off it.
--
-- DEFAULT true, NOT NULL: an item nobody has ruled on is served. Anything else
-- would take every existing row off the air the moment this lands.
--
-- WHO WRITES IT: the separate admin application (same boundary as app_config,
-- coupons and announcements). This dashboard only READS it — there is no tenant
-- UI to flip it, and none should be added.
--
-- WHAT IT COSTS TO ENFORCE: one predicate next to the approval_status one that
-- every retrieval path already carries. Both SQL retrieval functions are
-- recreated below; the dashboard's Drizzle queries and the widget worker's
-- Supabase queries carry the same predicate in code.
--
-- PARENT → CHILD PROPAGATION (the two triggers below)
-- A FILE or REFLINK row is a SOURCE row; the searchable text lives in the CHILD
-- chunk rows the pipeline writes (file_ref_id → parent). Turning off only the
-- parent would leave every chunk of that document answering customers, so:
--   * BEFORE INSERT — a new child inherits its parent's flag, which keeps a
--     re-crawl of a suppressed document from re-introducing live chunks.
--   * AFTER UPDATE OF is_admin_approved — flipping a parent flips its children
--     in the same statement, so the admin app suppresses a document by writing
--     one row. No recursion: children are never themselves parents, and the
--     `is distinct from` guard stops a write that changes nothing.
--
-- HNSW INDEX (deliberately untouched)
-- knowledge_document_chunks_embedding_hnsw is partial on
-- (is_active AND NOT is_deleted AND approval_status = 'APPROVED'). Adding
-- is_admin_approved to that predicate would need a rebuild, and rebuilding it
-- on a populated table needs CREATE INDEX CONCURRENTLY, which cannot run inside
-- the transaction the CLI wraps this file in. It is not needed for
-- correctness: the index rows stay a superset of the query's rows, so the
-- planner still uses it and Postgres applies the new predicate on the heap
-- fetch. If suppressed rows ever become numerous enough to matter, rebuild the
-- index by hand, off-peak:
--     SET maintenance_work_mem = '2GB';
--     CREATE INDEX CONCURRENTLY knowledge_document_chunks_embedding_hnsw_v2
--       ON public.knowledge_document_chunks
--       USING hnsw (embedding extensions.vector_cosine_ops)
--       WHERE is_active AND NOT is_deleted
--         AND approval_status = 'APPROVED' AND is_admin_approved;
--
-- DEPLOY ORDERING: this lands BEFORE the dashboard / widget-worker build that
-- reads the column — those queries select and filter on it and fail outright
-- against a table that does not have it. Nothing writes a `false` until the
-- admin app grows the control, so behaviour is unchanged until an operator
-- suppresses something.

-- ---------- 1. the column ---------------------------------------------------

alter table public.knowledge_document_chunks
  add column if not exists is_admin_approved boolean not null default true;

comment on column public.knowledge_document_chunks.is_admin_approved is
  'Platform-side switch: false takes this knowledge item off the air (written by the admin app only). ANDed with approval_status = ''APPROVED'' by every retrieval path. Children (file_ref_id) inherit and follow their parent.';

-- ---------- 2. parent → child propagation -----------------------------------

create or replace function public.knowledge_chunks_inherit_admin_approval()
returns trigger
language plpgsql
set search_path = ''
as $function$
declare
  v_parent boolean;
begin
  if new.file_ref_id is not null then
    select p.is_admin_approved
      into v_parent
      from public.knowledge_document_chunks p
     where p.id = new.file_ref_id;

    -- No parent row (orphaned chunk) → leave the inserted value alone.
    if v_parent is not null then
      new.is_admin_approved := v_parent;
    end if;
  end if;
  return new;
end;
$function$;

create or replace function public.knowledge_chunks_cascade_admin_approval()
returns trigger
language plpgsql
set search_path = ''
as $function$
begin
  update public.knowledge_document_chunks c
     set is_admin_approved = new.is_admin_approved
   where c.file_ref_id = new.id
     and c.is_admin_approved is distinct from new.is_admin_approved;
  return null;
end;
$function$;

drop trigger if exists trg_knowledge_chunks_inherit_admin_approval
  on public.knowledge_document_chunks;
create trigger trg_knowledge_chunks_inherit_admin_approval
  before insert on public.knowledge_document_chunks
  for each row
  when (new.file_ref_id is not null)
  execute function public.knowledge_chunks_inherit_admin_approval();

drop trigger if exists trg_knowledge_chunks_admin_approval_cascade
  on public.knowledge_document_chunks;
create trigger trg_knowledge_chunks_admin_approval_cascade
  after update of is_admin_approved on public.knowledge_document_chunks
  for each row
  when (old.is_admin_approved is distinct from new.is_admin_approved)
  execute function public.knowledge_chunks_cascade_admin_approval();

-- ---------- 3. retrieval functions gain the predicate -----------------------
-- Both are recreated verbatim except for the added
-- `AND kdc.is_admin_approved = true`. Return types are unchanged, so CREATE OR
-- REPLACE is enough (no DROP, no grant churn). The widget worker calls both
-- through Hyperdrive (workers/rc-widget-websocket/utils/pgvector.ts), so this
-- is what enforces the switch on the live chat path.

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
    -- Platform switch (20260910000000); false = taken off the air by an operator.
    AND kdc.is_admin_approved = true
    -- Validity window (offers/promos); null bounds are open.
    AND (kdc.start_date IS NULL OR kdc.start_date <= current_date)
    AND (kdc.end_date IS NULL OR kdc.end_date >= current_date)
    -- Index-backed match against the stored tsvector (uses the GIN index).
    AND kdc.content_tsv @@ websearch_to_tsquery('simple', p_query)
  ORDER BY rank DESC
  LIMIT p_match_count;
$function$;

create or replace function public.match_knowledge_chunks(
  p_team_id uuid,
  p_embedding extensions.vector,
  p_threshold double precision,
  p_match_count integer,
  p_content_type text default null::text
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
    -- Platform switch (20260910000000); false = taken off the air by an operator.
    AND kdc.is_admin_approved = true
    AND kdc.embedding IS NOT NULL
    AND (p_content_type IS NULL OR kdc.extracted_content_type = p_content_type)
    -- Validity window (offers/promos); null bounds are open.
    AND (kdc.start_date IS NULL OR kdc.start_date <= current_date)
    AND (kdc.end_date IS NULL OR kdc.end_date >= current_date)
    AND 1 - (kdc.embedding <=> p_embedding) > p_threshold
  ORDER BY kdc.embedding <=> p_embedding
  LIMIT p_match_count;
$function$;

-- CREATE OR REPLACE drops per-function SET clauses that are not restated, so
-- re-apply the search_path hardening (the <=> operator lives in `extensions` on
-- Supabase; tables are referenced unqualified).
alter function public.match_knowledge_chunks(uuid, extensions.vector, double precision, integer, text)
  set search_path = public, extensions;

-- The widget worker calls this as the postgres role over Hyperdrive; keep it
-- off PUBLIC / PostgREST.
revoke execute on function public.match_knowledge_chunks(uuid, extensions.vector, double precision, integer, text)
  from PUBLIC, anon, authenticated;
