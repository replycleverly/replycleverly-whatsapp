# ---------------------------------------------------------------------------
# supabase_db.py
# ---------------------------------------------------------------------------
# All Supabase database operations used by the knowledge processing pipeline:
#   get_supabase_client          — builds a service-role client (bypasses RLS)
#   fetch_knowledge_doc_row      — reads an existing knowledge_document_chunks row
#   mark_doc_error               — sets approval_status to ERROR on failure
#   update_knowledge_doc_success — marks the source doc job as done
#   store_direct_knowledge_content — writes user text verbatim (TEXT/FAQ, no AI)
#   store_reflink_scrape_snapshot  — records the scraped page text for diagnostics
#   update_knowledge_doc_error   — marks the source doc job as failed
#   insert_user_notification     — persists the bell notification
#
# Required environment variables:
#   SUPABASE_URL              — e.g. https://<project>.supabase.co
#   SUPABASE_SERVICE_ROLE_KEY — service-role secret (never expose to clients)
# ---------------------------------------------------------------------------

import logging
import os
try:
    import uuid6  # type: ignore[import-not-found]
except ImportError:
    uuid6 = None
from pathlib import Path
from datetime import datetime, timezone
from typing import Any, Optional
from supabase import Client, create_client
from .constants import SCRAPE_SNAPSHOT_MAX_CHARS, ApprovalStatus, JobStatus

logger = logging.getLogger(__name__)


def _new_uuid7() -> str:
    """Generate a UUIDv7 string on the app layer for DB row IDs."""
    if uuid6 is None:
        raise RuntimeError(
            "uuid6 package is not installed in the active Python environment. "
            "Install it with: pip install uuid6"
        )
    return str(uuid6.uuid7())


def _load_default_extraction_instruction() -> str:
    """Load the repository default extraction prompt markdown file."""
    file_name = "extraction_system_instruction.md"
    prompt_path = Path(__file__).with_name(file_name)
    if not prompt_path.exists():
        return ""
    return prompt_path.read_text(encoding="utf-8").strip()


def load_faq_extraction_instruction() -> str:
    """Load the dedicated FAQ-document extraction prompt (doc_tag=FAQ_FILE).

    FAQ uploads always use this prompt: the upload UI promises Q&A-pair
    extraction (Question/Answer sample template), so the generic three-tier
    resolution — team override / industry default — does not apply to them,
    mirroring how REFLINK keeps its own dedicated prompt. Returns "" when the
    file is missing so the caller can fall back to the generic prompt.
    """
    file_name = "faq_extraction_system_instruction.md"
    prompt_path = Path(__file__).with_name(file_name)
    if not prompt_path.exists():
        return ""
    return prompt_path.read_text(encoding="utf-8").strip()


# ---------------------------------------------------------------------------
# Client factory
# ---------------------------------------------------------------------------

def get_supabase_client() -> Client:
    """
    Create a Supabase client authenticated with the service-role key.

    The service-role key bypasses Row Level Security (RLS), which is necessary
    here because the pipeline runs server-side and needs to write to rows that
    belong to any user. Never use this client in browser-facing code.

    Returns:
        Authenticated Supabase Client instance.

    Raises:
        RuntimeError if SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY are missing.
    """
    url = os.environ.get("SUPABASE_URL")
    key = os.environ.get("SUPABASE_SERVICE_ROLE_KEY")

    if not url or not key:
        raise RuntimeError(
            "Both SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY must be set "
            "in the environment."
        )

    return create_client(url, key)


# ---------------------------------------------------------------------------
# Row reads
# ---------------------------------------------------------------------------

def fetch_uploaded_knowledge_file_row(supabase: Client, doc_id: str) -> dict[str, Any]:
    """
    Fetch an uploaded_knowledge_files row by its primary key UUID.

    Called at the start of the file-upload pipeline to retrieve the storage
    path and ownership metadata before any expensive AI calls run.

    Args:
        supabase: Authenticated Supabase client.
        doc_id:   UUID string of the target uploaded_knowledge_files row.

    Returns:
        Row data as a dict.

    Raises:
        RuntimeError if no row is found with the given id.
    """
    result = (
        supabase.table("uploaded_knowledge_files")
        .select("id, file_path, team_id, source_label, created_by, doc_tag, job_status")
        .eq("id", doc_id)
        .single()
        .execute()
    )

    if not result.data:
        raise RuntimeError(
            f"uploaded_knowledge_files row not found for id: {doc_id}")

    return result.data


def fetch_knowledge_doc_row(supabase: Client, doc_id: str) -> dict[str, Any]:
    """
    Fetch a knowledge_document_chunks row by its primary key UUID.

    Called at the start of the pipeline to retrieve team_id, source_label,
    created_by, content, uploaded_content, and doc_tag before any expensive AI
    calls run, so we can fail fast if the row does not exist.

    Args:
        supabase: Authenticated Supabase client.
        doc_id:   UUID string of the target knowledge_document_chunks row.
        job_status: One of JobStatus values (e.g., PENDING, FAILED).
    Returns:
        Row data as a dict (keys: id, team_id, source_label, created_by,
        content, uploaded_content, doc_tag).

    Raises:
        RuntimeError if no row is found with the given id.
    """
    result = (
        supabase.table("knowledge_document_chunks")
        .select("id, team_id, source_label, created_by, content, uploaded_content, doc_tag")
        .eq("id", doc_id)
        .single()
        .execute()
    )

    if not result.data:
        raise RuntimeError(
            f"knowledge_document_chunks row not found for id: {doc_id}")

    return result.data


def resolve_extraction_system_instruction(
    supabase: Client,
    team_id: str | None,
) -> str:
    """
    Resolve the extraction system prompt using a three-tier hierarchy:

    1. Team-level override: teams.extraction_prompt_override
       (set by platform admins via the admin panel — see criteria below)
    2. Industry default: system_domains.default_extraction_prompt
       (joined via teams.business_industry)
    3. Project fallback: modules/extraction_system_instruction.md

    Applies to generic FILE uploads only — REFLINK always uses its own
    modules/reflink_extraction_system_instruction.md, and FAQ_FILE uploads
    always use modules/faq_extraction_system_instruction.md (see
    load_faq_extraction_instruction); both ignore these tiers.

    Criteria for authoring an override (tiers 1 and 2). The response shape is
    HARD-ENFORCED by KNOWLEDGE_EXTRACTION_JSON_SCHEMA (constants.py) via
    response_json_schema, so the prompt must stay consistent with it:

      * Output contract: { "chunks": [ { content, content_type,
        image_url?, cta_url? } ] }. Do NOT instruct the model to produce any
        other fields — the schema silently drops them.
      * One chunk per distinct record (menu item, FAQ, policy, branch, …);
        `content` must be self-contained, searchable text with no summarising.
      * `content_type`: lowercase, 1–3 words, underscore_separated, consistent
        across similar chunks — the widget retrieves knowledge by this value
        (it feeds the worker's allowed-content-types cache), so unstable labels
        break retrieval.
      * Preserve every language present in the source verbatim; never invent
        facts, prices, or URLs that are not in the document.
      * Use modules/extraction_system_instruction.md as the reference template
        and keep overrides structurally close to it.

    Args:
        supabase: Authenticated Supabase client.
        team_id:  Team UUID used to look up team and industry prompts.

    Returns:
        Non-empty extraction system prompt string.

    Raises:
        RuntimeError when no prompt is available at any tier.
    """
    if team_id:
        team_result = (
            supabase.table("teams")
            .select("extraction_prompt_override, business_industry")
            .eq("id", team_id)
            .maybe_single()
            .execute()
        )
        team_data = team_result.data or {}

        team_prompt = team_data.get("extraction_prompt_override")
        if isinstance(team_prompt, str) and team_prompt.strip():
            logger.info(
                "using team-level extraction prompt for team_id=%s", team_id)
            return team_prompt.strip()

        industry = team_data.get("business_industry")
        if isinstance(industry, str) and industry.strip():
            domain_result = (
                supabase.table("system_domains")
                .select("default_extraction_prompt")
                .eq("key", industry.strip())
                .maybe_single()
                .execute()
            )
            domain_data = domain_result.data or {}
            industry_prompt = domain_data.get("default_extraction_prompt")
            if isinstance(industry_prompt, str) and industry_prompt.strip():
                logger.info(
                    "using industry extraction prompt for team_id=%s industry=%s",
                    team_id, industry,
                )
                return industry_prompt.strip()

    fallback_prompt = _load_default_extraction_instruction()
    if fallback_prompt:
        logger.info(
            "using default extraction prompt from extraction_system_instruction.md")
        return fallback_prompt

    raise RuntimeError(
        "No extraction prompt configured: no team/industry prompt found and "
        "modules/extraction_system_instruction.md is missing or empty"
    )


# ---------------------------------------------------------------------------
# Row writes — individual document updates
# ---------------------------------------------------------------------------

def _build_knowledge_doc_payload(
    row_id: str,
    created_by: str,
    team_id: str,
    doc_tag: str,
    approval_status: str,
    embedding: Optional[list[float]],
    now: str,
    source_label: Optional[str] = None,
    image_url: Optional[str] = None,
    cta_url: Optional[str] = None,
    file_ref_id: Optional[str] = None,
    chunk_index: Optional[int] = None,
    job_status: Optional[str] = None,
    job_completed_at: Optional[str] = None,
    summary_ai_metadata: Optional[dict] = None,
) -> dict[str, Any]:
    """Build a single knowledge_document_chunks insert payload dict."""
    payload: dict[str, Any] = {
        "id": row_id,
        "created_by": created_by,
        "team_id": team_id,
        "source_label": source_label,
        "doc_tag": doc_tag,
        "approval_status": approval_status,
        "embedding": embedding,
        "image_url": image_url,
        "cta_url": cta_url,
        "updated_at": now,
    }
    if file_ref_id is not None:
        payload["file_ref_id"] = file_ref_id
    if chunk_index is not None:
        payload["chunk_index"] = chunk_index
    if job_status is not None:
        payload["job_status"] = job_status
    if job_completed_at is not None:
        payload["job_completed_at"] = job_completed_at
    if summary_ai_metadata is not None:
        payload["summary_ai_metadata"] = summary_ai_metadata
    return payload


def insert_knowledge_doc(
    supabase: Client,
    created_by: str,
    team_id: str,
    doc_tag: str,
    approval_status: str,
    embedding: Optional[list[float]],
    source_label: Optional[str] = None,
    image_url: Optional[str] = None,
    cta_url: Optional[str] = None,
    file_ref_id: Optional[str] = None,
    chunk_index: Optional[int] = None,
    job_status: Optional[str] = None,
    job_completed_at: Optional[str] = None,
    summary_ai_metadata: Optional[dict] = None,
) -> dict[str, Any]:
    """Insert a single processed knowledge_document_chunks row."""
    now = datetime.now(timezone.utc).isoformat()
    payload = _build_knowledge_doc_payload(
        row_id=_new_uuid7(), created_by=created_by, team_id=team_id, doc_tag=doc_tag,
        approval_status=approval_status,
        embedding=embedding, now=now, source_label=source_label,
        image_url=image_url, cta_url=cta_url, file_ref_id=file_ref_id,
        chunk_index=chunk_index, job_status=job_status,
        job_completed_at=job_completed_at, summary_ai_metadata=summary_ai_metadata,
    )
    result = supabase.table(
        "knowledge_document_chunks").insert(payload).execute()
    if not result.data:
        raise RuntimeError(
            "failed to insert processed knowledge_document_chunks row")
    inserted_row = result.data[0]
    logger.info("inserted knowledge_document_chunks %s",
                inserted_row.get("id"))
    return inserted_row


def insert_knowledge_docs_batch(
    supabase: Client,
    rows: list[dict[str, Any]],
) -> list[dict[str, Any]]:
    """
    Insert multiple processed knowledge_document_chunks rows in a single DB call.

    Each element of `rows` must be a dict that can be passed directly to
    _build_knowledge_doc_payload (i.e. the same kwargs as insert_knowledge_doc,
    minus `supabase`). A shared `updated_at` timestamp is used for all rows.

    Args:
        supabase: Authenticated Supabase client.
        rows:     List of chunk-level dicts to insert.

    Returns:
        List of inserted row dicts (same order as `rows`).

    Raises:
        RuntimeError if the insert returns no data.
    """
    if not rows:
        return []

    now = datetime.now(timezone.utc).isoformat()
    payloads = [
        _build_knowledge_doc_payload(row_id=_new_uuid7(), now=now, **row)
        for row in rows
    ]

    result = supabase.table(
        "knowledge_document_chunks").insert(payloads).execute()

    if not result.data:
        raise RuntimeError(
            "failed to batch-insert knowledge_document_chunks rows")

    logger.info(
        "batch-inserted %d knowledge_document_chunks row(s)", len(result.data))
    return result.data


def mark_doc_error(supabase: Client, row_id: str) -> None:
    """
    Set approval_status to ERROR on the given knowledge_document_chunks row.

    Called in the exception handler when any step of the pipeline fails.
    Intentionally swallows its own errors so the original processing error
    is not masked.

    Args:
        supabase: Authenticated Supabase client.
        row_id:   UUID of the knowledge_document_chunks row to mark as failed.
    """
    try:
        now = datetime.now(timezone.utc).isoformat()

        supabase.table("knowledge_document_chunks").update({
            "approval_status": ApprovalStatus.ERROR,
            "updated_at":      now,
        }).eq("id", row_id).execute()

        logger.info("marked knowledge_document_chunks %s as ERROR", row_id)

    except Exception as exc:
        logger.error(
            "failed to mark knowledge_document_chunks %s as ERROR: %s", row_id, exc)


# ---------------------------------------------------------------------------
# Job status updates
# ---------------------------------------------------------------------------

def mark_uploaded_knowledge_file_processing(supabase: Client, doc_id: str) -> None:
    """
    Mark an uploaded_knowledge_files row as PROCESSING.

    Called immediately after the idempotency check passes, before any AI or
    storage work begins, to prevent duplicate processing if the webhook retries.
    """
    now = datetime.now(timezone.utc).isoformat()
    supabase.table("uploaded_knowledge_files").update({
        "job_status": JobStatus.PROCESSING,
        "updated_at": now,
    }).eq("id", doc_id).execute()
    logger.info(
        "marked uploaded_knowledge_files %s → job_status=PROCESSING", doc_id)


def mark_knowledge_doc_processing(supabase: Client, doc_id: str) -> None:
    """
    Mark a knowledge_document_chunks SOURCE row as PROCESSING.

    Called immediately after the idempotency check passes, before any AI or
    storage work begins, to prevent duplicate processing if the webhook retries.

    `error_details` is cleared so a stale reason from a previous transient
    failure is not shown while this run is in flight.
    """
    now = datetime.now(timezone.utc).isoformat()
    supabase.table("knowledge_document_chunks").update({
        "job_status": JobStatus.PROCESSING,
        "error_details": None,
        "updated_at": now,
    }).eq("id", doc_id).execute()
    logger.info(
        "marked knowledge_document_chunks %s → job_status=PROCESSING", doc_id)


def log_ai_usage_to_credit_ledger(
    supabase: Client,
    team_id: Optional[str],
    input_tokens: int,
    output_tokens: int,
    ai_model: str,
    metadata: Optional[dict[str, Any]] = None,
    ref_row_id: Optional[str] = None,
    ai_family: str = "gemini",
) -> None:
    """
    Record a model call in the credit_usage ledger (token audit).

    `ref_row_id` links the row to the knowledge_document_chunks source row
    (uploaded file / crawled link anchor) the tokens were spent on, so
    per-file consumption is a plain join instead of a JSONB dig.

    Knowledge indexing is not billed as a response credit (credits=0), but the
    token consumption must be auditable per model/family like every other AI
    call. The DB computes total_tokens and token_credits (generated columns),
    so a future switch to token-based billing picks these rows up untouched.
    Best-effort: a metering failure must never fail the pipeline.
    """
    try:
        if not team_id:
            logger.warning("credit ledger skip — no team_id for usage row")
            return
        team = (
            supabase.table("teams")
            .select("org_id")
            .eq("id", team_id)
            .single()
            .execute()
        )
        org_id = (team.data or {}).get("org_id")
        if not org_id:
            logger.warning("credit ledger skip — org not found for team %s", team_id)
            return

        supabase.table("credit_usage").insert({
            "org_id":        org_id,
            "team_id":       team_id,
            "action":        "knowledge_extraction",
            "credits":       0,
            "input_tokens":  int(input_tokens or 0),
            "output_tokens": int(output_tokens or 0),
            "ai_model":      ai_model,
            "ai_family":     ai_family,
            "ref_row_id":    ref_row_id,
            "metadata":      metadata or {},
        }).execute()
        logger.info(
            "credit ledger — knowledge extraction usage logged (team=%s in=%s out=%s)",
            team_id, input_tokens, output_tokens,
        )
    except Exception as exc:
        logger.error("credit ledger write failed (non-fatal): %s", exc)


def upsert_knowledge_document_chunks_batch(
    supabase: Client,
    upload_id: str,
    team_id: Optional[str],
    created_by: Optional[str],
    doc_tag: str,
    source_label: Optional[str],
    file_path: Optional[str],
    chunks: list[dict[str, Any]],
) -> list[dict[str, Any]]:
    """
    Upsert rows into knowledge_document_chunks in a single DB call.

    Preferred path uses (file_ref_id, chunk_index) as the conflict key so the
    operation is idempotent. If the database does not yet have that unique
    constraint, fall back to replacing all rows for the file_ref_id in one
    transaction-like sequence (delete then insert) so retries remain safe.

    Each element of `chunks` must contain:
        chunk_index     — int, zero-based position within the document.
        content         — str, the retrievable chunk text.
        content_type    — str, AI-classified category label for the chunk.
        image_url       — str | None
        cta_url         — str | None
    """
    logger.info(
        f"[supabase_db] Upserting {len(chunks)} knowledge_document_chunks rows")
    if not chunks:
        logger.info(f"[supabase_db] No chunks to upsert")
        return []
    if len(chunks) <= 3:
        for index, chunk in enumerate(chunks):
            logger.info(f"[supabase_db] Chunk {index}: {chunk}")
    now = datetime.now(timezone.utc).isoformat()
    chunk_indexes = [chunk["chunk_index"] for chunk in chunks]
    existing_by_index: dict[int, str] = {}

    existing_result = (
        supabase.table("knowledge_document_chunks")
        .select("id, chunk_index")
        .eq("file_ref_id", upload_id)
        .in_("chunk_index", chunk_indexes)
        .execute()
    )
    for row in existing_result.data or []:
        idx = row.get("chunk_index")
        row_id = row.get("id")
        if isinstance(idx, int) and isinstance(row_id, str):
            existing_by_index[idx] = row_id

    payloads = [
        {
            "id":             existing_by_index.get(chunk["chunk_index"]) or _new_uuid7(),
            "file_ref_id":    upload_id,
            "team_id":        team_id,
            "created_by":     created_by,
            "doc_tag":        doc_tag,
            "source_label":   source_label,
            "file_path":      file_path,
            "chunk_index":    chunk["chunk_index"],
            "content":        chunk["content"],
            "extracted_content_type": chunk.get("content_type", "faq"),
            "image_url":      chunk.get("image_url"),
            "cta_url":        chunk.get("cta_url"),
            # 768-dim pgvector embedding (RETRIEVAL_DOCUMENT); None when embedding
            # was unavailable — the chunk stays keyword-searchable regardless.
            "embedding":      chunk.get("embedding"),
            "approval_status": ApprovalStatus.APPROVED,
            "job_status":      JobStatus.SUCCESS,
            "job_completed_at": now,
            "updated_at":     now,
        }
        for chunk in chunks
    ]
    try:
        logger.info(
            f"Upserting {len(payloads)} knowledge_document_chunks rows")
        result = (
            supabase.table("knowledge_document_chunks")
            .upsert(payloads, on_conflict="file_ref_id,chunk_index")
            .execute()
        )
    except Exception as exc:
        error_text = str(exc)
        logger.error(f"Upsert error: {error_text}")
        if "42P10" not in error_text and "no unique or exclusion constraint" not in error_text:
            raise

        logger.warning(
            "knowledge_document_chunks upsert constraint missing for upload %s; "
            "falling back to replace-all semantics",
            upload_id,
        )
        supabase.table("knowledge_document_chunks").delete().eq(
            "file_ref_id", upload_id
        ).execute()
        result = supabase.table(
            "knowledge_document_chunks").insert(payloads).execute()

    if not result.data:
        raise RuntimeError("failed to write knowledge_document_chunks rows")
    logger.info(
        "wrote %d knowledge_document_chunks row(s) for upload %s",
        len(result.data), upload_id,
    )
    return result.data


def update_uploaded_knowledge_file_success(
    supabase: Client,
    doc_id: str,
    doc_tag: str | None = None,
    summary_ai_metadata: Optional[dict] = None,
) -> None:
    """
    Mark an uploaded_knowledge_files row as successfully processed.
    """
    now = datetime.now(timezone.utc).isoformat()

    payload: dict[str, Any] = {
        "job_status":          JobStatus.SUCCESS,
        "job_completed_at":    now,
        "doc_tag":             doc_tag,
        "summary_ai_metadata": summary_ai_metadata,
        "updated_at":          now,
    }
    supabase.table("uploaded_knowledge_files").update(
        payload).eq("id", doc_id).execute()

    logger.info(
        "updated uploaded_knowledge_files %s → job_status=SUCCESS", doc_id)


def update_knowledge_doc_success(
    supabase: Client,
    doc_id: str,
    doc_tag: str | None = None,
    embedding_metadata: Optional[dict] = None
) -> None:
    """
    Mark a knowledge_document_chunks row as successfully processed.

    Sets job_status=SUCCESS, job_completed_at, doc_tag, summary_ai_metadata, and
    approval_status=APPROVED (documents go live immediately — no manual review).
    Called once the pipeline has finished extracting and inserting chunk rows.

    Args:
        supabase:           Authenticated Supabase client.
        doc_id:             UUID of the knowledge_document_chunks row to update.
        doc_tag:            Optional doc_tag value to write.
        embedding_metadata: Optional dict containing embedding model metadata.
    """
    now = datetime.now(timezone.utc).isoformat()

    supabase.table("knowledge_document_chunks").update({
        "job_status":          JobStatus.SUCCESS,
        "job_completed_at":    now,
        "doc_tag":             doc_tag,
        "summary_ai_metadata": embedding_metadata,
        "approval_status":     ApprovalStatus.APPROVED,
    }).eq("id", doc_id).execute()

    logger.info(
        "updated knowledge_document_chunks %s → job_status=SUCCESS", doc_id)


def store_direct_knowledge_content(
    supabase: Client,
    doc_id: str,
    content: str,
    content_type: str,
    doc_tag: str | None = None,
) -> None:
    """
    Write user-supplied content directly onto a knowledge_document_chunks row and
    mark it complete — no AI extraction.

    Used by the TEXT and FAQ pipelines, where the content is entered by the user
    and needs no scraping or model processing. The row itself becomes the
    retrievable knowledge record: content is stored verbatim and
    extracted_content_type drives content-type retrieval.

    Sets content, extracted_content_type, approval_status=APPROVED,
    job_status=SUCCESS, and job_completed_at.
    """
    now = datetime.now(timezone.utc).isoformat()

    payload: dict[str, Any] = {
        "content":                content,
        "extracted_content_type": content_type,
        "approval_status":        ApprovalStatus.APPROVED,
        "job_status":             JobStatus.SUCCESS,
        "job_completed_at":       now,
        "updated_at":             now,
    }
    if doc_tag is not None:
        payload["doc_tag"] = doc_tag

    supabase.table("knowledge_document_chunks").update(
        payload).eq("id", doc_id).execute()

    logger.info(
        "stored direct knowledge content %s → content_type=%s job_status=SUCCESS",
        doc_id, content_type)


def store_image_extraction(
    supabase: Client,
    doc_id: str,
    content: str,
    description: str,
    ai_model: str,
    ai_family: str,
    input_tokens: int,
    output_tokens: int,
    doc_tag: str | None = None,
) -> None:
    """
    Write a vision extraction onto the IMAGE row itself and mark it complete.

    Images are NOT chunked. A picture is one knowledge item, and the object key
    that renders it (`image_url`) lives on this row — splitting it into child
    chunks would leave the retrievable rows with no image to show and put an
    extra card in the KB's Images tab for every upload.

    `content` is what retrieval actually sees: the tenant's own title/description
    first, the extraction after (composed by the caller). Postgres regenerates
    content_tsv from it, and the embedder fills the vector — which is why the
    stale embedding is cleared here rather than left describing the old text.

    The raw model output is kept separately in summary_ai_metadata so the
    dashboard can recompose `content` after a title edit without paying for
    vision again.
    """
    now = datetime.now(timezone.utc).isoformat()

    payload: dict[str, Any] = {
        "content":             content,
        "embedding":           None,
        "summary_ai_metadata": {
            "vision": {
                "model":         ai_model,
                "provider":      ai_family,
                "extracted_at":  now,
                "description":   description,
                "input_tokens":  input_tokens,
                "output_tokens": output_tokens,
            }
        },
        "approval_status":  ApprovalStatus.APPROVED,
        "job_status":       JobStatus.SUCCESS,
        "job_completed_at": now,
    }
    if doc_tag:
        payload["doc_tag"] = doc_tag

    supabase.table("knowledge_document_chunks").update(
        payload).eq("id", doc_id).execute()

    logger.info(
        "stored image extraction on %s (%d chars, model=%s)",
        doc_id, len(content), ai_model,
    )


def store_reflink_scrape_snapshot(
    supabase: Client,
    doc_id: str,
    uploaded_content: dict[str, Any] | None,
    text: str,
    source: str,
) -> None:
    """
    Record what the extractor was actually given, on the REFLINK anchor row.

    Merges a `scrape` key into the anchor's existing uploaded_content ({title,
    desc}) — title/desc must survive, the dashboard renders the URL item from
    them.

    Why this exists: when a scraper silently drops most of a page, the chunks
    alone cannot tell you whether the fact was missing from the site, lost in
    scraping, or dropped by the model. Without a record of the scrape the only
    way to tell them apart is re-running the scraper by hand, against a page
    that may have changed since.

    Best-effort — a failure here must never fail an otherwise-good index.
    """
    try:
        snapshot = (text or "")[:SCRAPE_SNAPSHOT_MAX_CHARS]
        merged = dict(uploaded_content or {})
        merged["scrape"] = {
            "source":     source,
            "chars":      len(text or ""),
            "truncated":  len(text or "") > SCRAPE_SNAPSHOT_MAX_CHARS,
            "fetched_at": datetime.now(timezone.utc).isoformat(),
            "text":       snapshot,
        }

        supabase.table("knowledge_document_chunks").update({
            "uploaded_content": merged,
        }).eq("id", doc_id).execute()

        logger.info(
            "stored scrape snapshot for %s → source=%s chars=%d",
            doc_id, source, len(text or ""))

    except Exception as exc:  # noqa: BLE001 — diagnostics only
        logger.error(
            "failed to store scrape snapshot for %s: %s", doc_id, exc)


def update_uploaded_knowledge_file_error(
    supabase: Client,
    doc_id: str,
    ai_error: str,
) -> None:
    """
    Mark an uploaded_knowledge_files row as failed.
    """
    try:
        now = datetime.now(timezone.utc).isoformat()

        supabase.table("uploaded_knowledge_files").update({
            "job_status":    JobStatus.FAILED,
            "error_details": {"error": ai_error},
            "updated_at":    now,
        }).eq("id", doc_id).execute()

        logger.info("marked uploaded_knowledge_files %s as FAILED", doc_id)

    except Exception as exc:
        logger.error(
            "failed to mark uploaded_knowledge_files %s as FAILED: %s", doc_id, exc
        )


def update_knowledge_doc_error(
    supabase: Client,
    doc_id: str,
    ai_error: str,
    user_message: Optional[str] = None,
) -> None:
    """
    Mark a knowledge_document_chunks row as failed.

    Sets job_status=FAILED and stores the reason in error_details:
      - `error`  — customer-facing copy; this is what the dashboard renders.
      - `detail` — the raw exception text, kept for support/debugging only.

    Callers pass `user_message` (from modules.error_messages.to_user_message) so
    a raw SDK response never lands in the field the UI reads. When it is omitted
    the raw text is used for both, which is only safe for handler-authored copy.

    Intentionally swallows its own errors so the original exception is not masked.

    Args:
        supabase:      Authenticated Supabase client.
        doc_id:        UUID of the knowledge_document_chunks row to mark failed.
        ai_error:      Raw error text from the caught exception.
        user_message:  Customer-facing replacement for `ai_error`.
    """
    try:
        now = datetime.now(timezone.utc).isoformat()

        supabase.table("knowledge_document_chunks").update({
            "job_status":    JobStatus.FAILED,
            "error_details": {
                "error":  user_message or ai_error,
                "detail": ai_error,
            },
            "updated_at":    now,
        }).eq("id", doc_id).execute()

        logger.info("marked knowledge_document_chunks %s as FAILED", doc_id)

    except Exception as exc:
        logger.error(
            "failed to mark knowledge_document_chunks %s as FAILED: %s", doc_id, exc
        )


def mark_knowledge_doc_retryable(
    supabase: Client,
    doc_id: str,
    ai_error: str,
    user_message: Optional[str] = None,
) -> None:
    """
    Release a row back to PENDING after a TRANSIENT failure (429 / 5xx overload).

    The run is not over — the queue consumer will redeliver the message and the
    pipeline runs again from the top. Leaving the row PROCESSING would trip the
    webhook's idempotency guard and block that redelivery, and marking it FAILED
    would show the user a permanent error for something still being retried, so
    it goes back to PENDING (the dashboard keeps rendering "Indexing…").

    The reason is still recorded under error_details (customer copy in `error`,
    raw text in `detail`, flagged `transient`) so the last overload is visible
    while retries continue.

    Intentionally swallows its own errors so the original exception is not masked.
    """
    try:
        now = datetime.now(timezone.utc).isoformat()

        supabase.table("knowledge_document_chunks").update({
            "job_status":    JobStatus.PENDING,
            "error_details": {
                "error":     user_message or ai_error,
                "detail":    ai_error,
                "transient": True,
            },
            "updated_at":    now,
        }).eq("id", doc_id).execute()

        logger.info(
            "released knowledge_document_chunks %s → job_status=PENDING (transient)",
            doc_id,
        )

    except Exception as exc:
        logger.error(
            "failed to release knowledge_document_chunks %s to PENDING: %s",
            doc_id, exc,
        )


# ---------------------------------------------------------------------------
# Notifications
# ---------------------------------------------------------------------------

def insert_user_notification(
    supabase: Client,
    user_id: str,
    content: dict[str, str],
    team_id: Optional[str] = None,
    org_id: Optional[str] = None,
    route_to: Optional[str] = None,
) -> None:
    """
    Insert a persistent notification record into the user_notifications table.

    This ensures the dashboard notification bell shows the review request even
    when the user is offline and misses the Realtime broadcast.

    Args:
        supabase:  Authenticated Supabase client.
        user_id:   UUID of the user who uploaded the document.
        content:   Arbitrary dict stored as jsonb (e.g. {'title': ..., 'desc': ...}).
        team_id:   Optional UUID of the team (foreign key → teams.id).
        org_id:    Optional UUID of the organization (foreign key → organizations.id).
        route_to:  Optional route the notification links to.
    """
    now = datetime.now(timezone.utc).isoformat()

    supabase.table("user_notifications").insert({
        "id":         _new_uuid7(),
        "user_id":    user_id,
        "content":    content,
        "team_id":    team_id,
        "org_id":     org_id,
        "route_to":   route_to,
        "created_at": now,
        "updated_at": now,
    }).execute()

    logger.info("inserted notification for user %s", user_id)
