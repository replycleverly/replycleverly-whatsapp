# ---------------------------------------------------------------------------
# modules/image_kind_handler.py
# ---------------------------------------------------------------------------
# Processing pipeline for Image-tab uploads (doc_tag=IMAGE).
#
# WHY THIS EXISTS
# ---------------
# An IMAGE row's only searchable text used to be the title the tenant typed.
# Retrieval embeds `content` (and Postgres generates content_tsv from it), so a
# product-overview picture titled "Products and Services" was represented by
# three generic words — and because nothing ever embedded an IMAGE row at all,
# match_knowledge_chunks' `embedding IS NOT NULL` excluded it outright. The
# image sat in the knowledge base while the bot answered "tell me about your
# products" from text alone.
#
# HOW IT DIFFERS FROM FileKindHandler
# -----------------------------------
# Files are split into child chunk rows. Images are NOT: a picture is one
# knowledge item, and the object key that renders it (`image_url`) lives on the
# parent row. Chunking would produce retrievable rows with no image attached and
# an extra card in the KB's Images tab per upload. So the extracted text is
# folded back onto the SAME row, and the vision output that produced it is kept
# in summary_ai_metadata so the dashboard can recompose `content` after a title
# edit without paying for the model again.
#
# Pipeline:
#   1. Download the image from R2
#   2. Gemini vision extraction (OpenAI backup) — the same call the Files
#      dropzone already uses for images
#   3. Log token usage to the credit ledger (credits=0 — indexing is not billed)
#   4. Compose content (tenant's words first, extraction after) and store it
#   5. Trigger embedding for the row
#   6. Send the review notification
# ---------------------------------------------------------------------------

import logging

from flask import jsonify

from .constants import EXTRACTION_MODEL, IMAGE_MIME_BY_EXTENSION, KnowledgeDocTag
from .correlation import get_correlation_logger, with_correlation_id
from .embedder_trigger import trigger_row_embedding
from .gemini_extractor import run_knowledge_extraction_from_image
from .notifier import send_review_notification
from .r2_storage import download_file
from .supabase_db import (
    log_ai_usage_to_credit_ledger,
    resolve_extraction_system_instruction,
    store_image_extraction,
    update_knowledge_doc_error,
)

logger = logging.getLogger(__name__)

# Guard against a runaway response dominating a retrieval prompt. Sized off real
# output: a dense product infographic (four cards, twenty feature bullets)
# transcribes to ~1350 characters, and cutting that short drops whole features —
# exactly the words a customer would search for. This is a ceiling, not a budget.
MAX_DESCRIPTION_CHARS = 2400


def _truncate_at_boundary(text: str, max_chars: int) -> str:
    """
    Trim to the cap without slicing a word or sentence in half — a half-word is
    noise in both the vector and the tsvector. Prefer the last sentence end,
    then the last space. The 60% floor stops a text whose first full stop comes
    very early from being cut to almost nothing.
    """
    if len(text) <= max_chars:
        return text
    window = text[:max_chars]
    sentence_end = window.rfind(". ")
    if sentence_end > max_chars * 0.6:
        return window[:sentence_end + 1]
    word_end = window.rfind(" ")
    return (window[:word_end] if word_end > 0 else window).rstrip()


def compose_image_content(
    title: str,
    description: str | None,
    extracted: str | None,
) -> str:
    """
    Build the searchable `content` for an IMAGE row.

    The tenant's words lead deliberately: when they wrote a good title and
    description, that is the best statement of why the image is in the KB and it
    should dominate the vector. The extraction follows as supporting detail.

    Falls back to the title alone — exactly what the row held before extraction
    existed — so an empty or failed extraction is a no-op, never a row left
    worse off than before.

    MUST stay in step with composeImageContent() in the dashboard's
    lib/knowledge/image-content.ts, which recomposes this same string from the
    stored extraction when the tenant edits the title or description. If the two
    drift, a metadata edit silently changes what the image is findable by.
    """
    title = (title or "").strip()
    description = (description or "").strip()
    extracted = (extracted or "").strip()

    owner = " — ".join([part for part in (title, description) if part])
    composed = "\n".join([part for part in (owner, extracted) if part]).strip()
    return composed or title


class ImageKindHandler:
    """
    Processes one Image-tab upload end-to-end.

    Best-effort by design: extraction only decides WHICH text represents the
    image. A failure leaves the row with its title-only content, which is what
    shipped before this handler existed — never an unusable row.
    """

    def __init__(
        self,
        supabase,
        doc_id: str,
        doc_row: dict,
        file_path: str,
        file_extension: str,
        original_file_name: str,
        user_id: str | None,
        source_label: str | None,
        team_id: str | None,
        correlation_id: str | None = None,
    ):
        self.supabase = supabase
        self.doc_id = doc_id
        self.doc_row = doc_row or {}
        self.file_path = file_path
        self.file_extension = file_extension
        self.original_file_name = original_file_name
        self.user_id = user_id
        self.source_label = source_label
        self.team_id = team_id
        self.correlation_id = correlation_id
        self.logger = get_correlation_logger(logger, correlation_id)

    # -- helpers ------------------------------------------------------------

    def _owner_fields(self) -> tuple[str, str | None]:
        """
        The tenant's typed title/description.

        uploaded_content is the dashboard's display record ({"title", "desc"});
        `content` is the fallback because the upload seeds it with the title
        before any extraction has run.
        """
        uploaded = self.doc_row.get("uploaded_content") or {}
        if not isinstance(uploaded, dict):
            uploaded = {}
        title = (uploaded.get("title") or "").strip() or (
            self.doc_row.get("content") or "").strip()
        desc = uploaded.get("desc")
        return title, (desc.strip() if isinstance(desc, str) else None)

    # -- pipeline -----------------------------------------------------------

    def run(self):
        try:
            mime_type = IMAGE_MIME_BY_EXTENSION.get(self.file_extension)
            if not mime_type:
                # Should be unreachable: the trigger and SUPPORTED_EXTENSIONS
                # both gate on the same extension list.
                raise RuntimeError(
                    f"Unsupported image extension '{self.file_extension}'")

            # ---------------------------------------------------------------
            # Step 1: download
            # ---------------------------------------------------------------
            self.logger.info(
                "[image-pipeline] step 1 — downloading %s", self.file_path)
            image_bytes = download_file(self.file_path)
            self.logger.info(
                "[image-pipeline] downloaded %s bytes", f"{len(image_bytes):,}")

            # ---------------------------------------------------------------
            # Step 2: vision extraction (Gemini, OpenAI backup)
            # ---------------------------------------------------------------
            extraction_system_instruction = resolve_extraction_system_instruction(
                supabase=self.supabase,
                team_id=self.team_id,
            )
            self.logger.info(
                "[image-pipeline] step 2 — Gemini vision extraction (%s)",
                self.file_extension)
            chunks, usage = run_knowledge_extraction_from_image(
                image_bytes,
                mime_type=mime_type,
                doc_tag=KnowledgeDocTag.IMAGE,
                extraction_system_instruction=extraction_system_instruction,
            )

            # The extractor returns knowledge chunks; for an image they are the
            # readable content of one picture, so they are joined back into a
            # single description rather than stored as separate rows.
            description = _truncate_at_boundary(
                "\n".join(
                    (chunk.get("content") or "").strip()
                    for chunk in (chunks or [])
                    if (chunk.get("content") or "").strip()
                ).strip(),
                MAX_DESCRIPTION_CHARS,
            )

            # ---------------------------------------------------------------
            # Step 3: token audit (credits=0 — indexing is not a billed answer)
            # ---------------------------------------------------------------
            log_ai_usage_to_credit_ledger(
                supabase=self.supabase,
                team_id=self.team_id,
                input_tokens=usage.get("input_token_count", 0),
                output_tokens=usage.get("output_token_count", 0),
                # Reflect the model that actually ran — extraction fails over to
                # the OpenAI backup when Gemini is overloaded.
                ai_model=usage.get("model") or EXTRACTION_MODEL,
                ai_family=usage.get("ai_family") or "gemini",
                ref_row_id=self.doc_id,
                metadata={
                    "source_doc_id": self.doc_id,
                    "file_path": self.file_path,
                    "kind": KnowledgeDocTag.IMAGE,
                },
            )

            if not description:
                # Nothing legible. The row keeps its title-only content and is
                # still embedded below — being absent from the vector index is
                # the very bug this pipeline exists to fix.
                self.logger.warning(
                    "[image-pipeline] no readable content extracted — keeping title only")

            # ---------------------------------------------------------------
            # Step 4: compose + store on the row itself
            # ---------------------------------------------------------------
            title, desc = self._owner_fields()
            content = compose_image_content(title, desc, description)
            store_image_extraction(
                supabase=self.supabase,
                doc_id=self.doc_id,
                content=content,
                description=description,
                ai_model=usage.get("model") or EXTRACTION_MODEL,
                ai_family=usage.get("ai_family") or "gemini",
                input_tokens=usage.get("input_token_count", 0),
                output_tokens=usage.get("output_token_count", 0),
                doc_tag=KnowledgeDocTag.IMAGE,
            )
            self.logger.info(
                "[image-pipeline] step 4 — stored %d chars of content", len(content))

            # ---------------------------------------------------------------
            # Step 5: embed the row (bge-m3, out of band)
            # ---------------------------------------------------------------
            # By ROW id, not by document: an image is one knowledge item, so the
            # vision text went onto the upload row itself and there are no child
            # chunks to find. Asking for children here matches nothing, and the
            # worker's 200 would leave the row unembedded and unreachable by
            # vector search.
            trigger_row_embedding(self.doc_id, correlation_id=self.correlation_id)

            # ---------------------------------------------------------------
            # Step 6: notify
            # ---------------------------------------------------------------
            if self.user_id:
                send_review_notification(
                    self.supabase,
                    self.user_id,
                    self.original_file_name,
                    chunk_count=1,
                    source_label=self.source_label or "",
                    summary=content[:200],
                    success=True,
                    doc_id=self.doc_id,
                )

            return jsonify(with_correlation_id({
                "status": "success",
                "doc_id": self.doc_id,
                "chunk_count": 1,
                "extracted_chars": len(description),
            }, self.correlation_id)), 200

        except Exception as exc:
            self.logger.error("[image-pipeline] failed: %s", exc)
            update_knowledge_doc_error(self.supabase, self.doc_id, str(exc))
            if self.user_id:
                send_review_notification(
                    self.supabase,
                    self.user_id,
                    self.original_file_name,
                    chunk_count=0,
                    source_label=self.source_label or "",
                    summary="",
                    success=False,
                    doc_id=self.doc_id,
                )
            return jsonify(with_correlation_id({
                "status": "error",
                "message": str(exc),
            }, self.correlation_id)), 500
