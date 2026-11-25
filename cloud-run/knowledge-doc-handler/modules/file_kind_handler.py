# ---------------------------------------------------------------------------
# modules/file_kind_handler.py
# ---------------------------------------------------------------------------
# Encapsulates the full processing pipeline for file-based knowledge uploads.
#
# Pipeline:
#   1. Download file from R2
#   2. Extract chunks with Gemini (gemini_extractor layer, JSON mode)
#   3. Validate chunks
#   4. Batch embed all chunks
#   5. Upsert knowledge_document_chunks
#   6. Mark the source knowledge_document_chunks row as SUCCESS
#   7. Send review notification
# ---------------------------------------------------------------------------

import logging

from flask import jsonify

from .constants import KnowledgeDocTag
from .correlation import get_correlation_logger, with_correlation_id
from .extractor import extract_text
from .embedder_trigger import trigger_embedding
from .gemini_extractor import (
    run_knowledge_extraction,
    run_knowledge_extraction_from_image,
    run_knowledge_extraction_from_pdf,
)
from .notifier import send_review_notification
from .constants import EXTRACTION_MODEL, IMAGE_MIME_BY_EXTENSION
from .supabase_db import (
    load_faq_extraction_instruction,
    log_ai_usage_to_credit_ledger,
    resolve_extraction_system_instruction,
    upsert_knowledge_document_chunks_batch,
    update_knowledge_doc_success,
)

logger = logging.getLogger(__name__)


# ---------------------------------------------------------------------------
# Helpers
# ---------------------------------------------------------------------------

def _validate_chunks(chunks: list[dict], correlation_logger) -> list[dict]:
    """
    Clean and validate extracted chunks.

    - Strips whitespace from content.
    - Removes chunks with empty or blank content.
    - Normalizes content_type, image_url, cta_url.
    """
    valid: list[dict] = []
    for chunk in chunks:
        content = (chunk.get("content") or "").strip()
        if not content:
            correlation_logger.warning(
                "[file-pipeline] skipping chunk - empty content")
            continue

        image_url = chunk.get("image_url")
        if not isinstance(image_url, str) or not image_url.strip():
            image_url = None

        cta_url = chunk.get("cta_url")
        if not isinstance(cta_url, str) or not cta_url.strip():
            cta_url = None

        content_type = chunk.get("content_type")
        if not isinstance(content_type, str) or not content_type.strip():
            # Matches the extracted_content_type column default ('faq').
            content_type = "faq"
        else:
            content_type = content_type.strip().lower()

        valid.append({
            "content": content,
            "content_type": content_type,
            "image_url": image_url,
            "cta_url": cta_url,
        })

    return valid


# ---------------------------------------------------------------------------
# Handler
# ---------------------------------------------------------------------------

class FileKindHandler:
    """
    Processes a file-based knowledge upload end-to-end.

    Instantiated by the webhook handler after the idempotency check passes
    and the source knowledge_document_chunks row has been marked PROCESSING.
    """

    def __init__(
        self,
        supabase,
        upload_id: str,
        file_path: str,
        file_extension: str,
        original_file_name: str,
        user_id: str | None,
        source_label: str | None,
        team_id: str | None,
        file_bytes: bytes,
        doc_tag: str | None = None,
        correlation_id: str | None = None,
    ):
        self.supabase = supabase
        self.upload_id = upload_id
        self.file_path = file_path
        self.file_extension = file_extension
        self.original_file_name = original_file_name
        self.user_id = user_id
        self.source_label = (
            source_label if isinstance(source_label, str) and source_label.strip()
            else None
        )
        self.team_id = team_id
        self.file_bytes = file_bytes
        self.doc_tag = doc_tag
        self.correlation_id = correlation_id
        self.logger = get_correlation_logger(logger, correlation_id)

    def run(self):
        """Run the full pipeline and return a Flask JSON response tuple."""
        try:
            # FAQ document uploads use the dedicated Q&A extraction prompt —
            # the upload UI promises Question/Answer pairs, so the generic
            # team/industry prompt tiers don't apply (mirrors REFLINK's own
            # prompt). Fall back to the generic resolution if the file is
            # missing so extraction never hard-fails on a packaging mistake.
            is_faq_file = (
                self.doc_tag or "").strip().upper() == KnowledgeDocTag.FAQ_FILE
            extraction_system_instruction = (
                load_faq_extraction_instruction() if is_faq_file else ""
            )
            if is_faq_file and extraction_system_instruction:
                self.logger.info(
                    "[file-pipeline] doc_tag=FAQ_FILE — using dedicated FAQ extraction prompt")
            else:
                extraction_system_instruction = resolve_extraction_system_instruction(
                    supabase=self.supabase,
                    team_id=self.team_id,
                )
            self.logger.info("[file-pipeline] resolved extraction system instruction: %s",
                             extraction_system_instruction
                             )
            # ------------------------------------------------------------------
            # Step 1: Gemini extraction
            # ------------------------------------------------------------------
            if self.file_extension == ".pdf":
                self.logger.info(
                    "[file-pipeline] step 1 — PDF: Gemini native extraction")
                chunks, usage = run_knowledge_extraction_from_pdf(
                    self.file_bytes,
                    doc_tag=self.doc_tag,
                    extraction_system_instruction=extraction_system_instruction,
                )
            elif self.file_extension in IMAGE_MIME_BY_EXTENSION:
                self.logger.info(
                    "[file-pipeline] step 1 — image: Gemini vision extraction (%s)",
                    self.file_extension)
                chunks, usage = run_knowledge_extraction_from_image(
                    self.file_bytes,
                    mime_type=IMAGE_MIME_BY_EXTENSION[self.file_extension],
                    doc_tag=self.doc_tag,
                    extraction_system_instruction=extraction_system_instruction,
                )
            else:
                self.logger.info(
                    "[file-pipeline] step 1 — text extraction (%s)", self.file_extension)
                extracted_text = extract_text(
                    self.file_bytes, self.file_extension)
                self.logger.info(
                    "[file-pipeline] extracted %s chars", f"{len(extracted_text):,}")
                chunks, usage = run_knowledge_extraction(
                    extracted_text,
                    doc_tag=self.doc_tag,
                    extraction_system_instruction=extraction_system_instruction,
                )

            if not chunks:
                raise RuntimeError(
                    "Gemini extraction returned no valid chunks")
            self.logger.info(
                "[file-pipeline] %d chunk(s) extracted", len(chunks))

            # Token audit: extraction consumption goes to the credit ledger
            # (credits=0 — indexing is not billed as a response). Chunk rows
            # never carry usage; the ledger is the single metering store.
            log_ai_usage_to_credit_ledger(
                supabase=self.supabase,
                team_id=self.team_id,
                input_tokens=usage.get("input_token_count", 0),
                output_tokens=usage.get("output_token_count", 0),
                # Reflect the model that actually ran — extraction fails over to
                # the OpenAI backup when Gemini is overloaded, so the ledger must
                # not always say Gemini.
                ai_model=usage.get("model") or EXTRACTION_MODEL,
                ai_family=usage.get("ai_family") or "gemini",
                ref_row_id=self.upload_id,
                metadata={
                    "source_doc_id": self.upload_id,
                    "file_path": self.file_path,
                },
            )

            # ------------------------------------------------------------------
            # Step 2: Validate chunks
            # ------------------------------------------------------------------
            self.logger.info("[file-pipeline] step 2 — validating chunks")
            chunks = _validate_chunks(chunks, self.logger)
            if not chunks:
                raise RuntimeError("No valid chunks after validation")
            self.logger.info(
                "[file-pipeline] %d chunk(s) passed validation", len(chunks))

            # FAQ document uploads are always FAQ content: every extracted Q&A
            # pair is served via extracted_content_type = "faq" (like manual FAQs
            # and the FAQ tab), so force it here instead of trusting the model's
            # per-chunk classification — the prompt already asks for it, this
            # guarantees it.
            if (self.doc_tag or "").strip().upper() == KnowledgeDocTag.FAQ_FILE:
                for chunk in chunks:
                    chunk["content_type"] = "faq"
                self.logger.info(
                    "[file-pipeline] doc_tag=FAQ_FILE — forced content_type='faq' on all chunks")

            # ------------------------------------------------------------------
            # Step 4: Upsert chunk rows into knowledge_document_chunks
            # Idempotent on (file_ref_id, chunk_index) — safe to retry.
            # ------------------------------------------------------------------
            self.logger.info(
                "[file-pipeline] step 4 — upserting %d chunk row(s)", len(chunks))
            doc_tag = self.doc_tag or KnowledgeDocTag.FILE
            self.logger.info(
                f"[file-pipeline] doc_tag for upsert set to: {doc_tag}")
            # Chunks are written with embedding = NULL (keyword-searchable). The
            # embedding is done OFF Cloud Run by the rc-knowledge-embedder worker
            # (Workers AI bge-m3), triggered below — Cloud Run no longer calls
            # Gemini's embedding endpoint (the source of the 503 overloads).
            upserted = upsert_knowledge_document_chunks_batch(
                supabase=self.supabase,
                upload_id=self.upload_id,
                team_id=self.team_id,
                created_by=self.user_id,
                doc_tag=doc_tag,
                source_label=self.source_label,
                file_path=self.file_path,
                chunks=[
                    {
                        "chunk_index":    idx,
                        "content":        chunk["content"],
                        "content_type":   chunk.get("content_type"),
                        "image_url":      chunk.get("image_url"),
                        "cta_url":        chunk.get("cta_url"),
                        "embedding":      None,
                    }
                    for idx, chunk in enumerate(chunks)
                ],
            )
            self.logger.info(
                "[file-pipeline] %d chunk row(s) upserted", len(upserted))

            # Kick off embedding on the Cloudflare worker (bge-m3). Best-effort:
            # a failure leaves the chunks keyword-only and re-embeddable on the
            # next trigger — never fails the extraction.
            trigger_embedding(self.upload_id, self.correlation_id)

            # ------------------------------------------------------------------
            # Step 5: Mark the SOURCE knowledge_document_chunks row as SUCCESS
            # (the mirror table uploaded_knowledge_files is gone — the source
            # chunk row created at upload time is the single upload anchor).
            # ------------------------------------------------------------------
            self.logger.info(
                "[file-pipeline] step 5 — marking source doc %s as SUCCESS", self.upload_id)
            update_knowledge_doc_success(
                supabase=self.supabase,
                doc_id=self.upload_id,
                doc_tag=doc_tag,
                embedding_metadata=None,
            )

            # ------------------------------------------------------------------
            # Step 6: Send review notification
            # ------------------------------------------------------------------
            self.logger.info("[file-pipeline] step 6 — sending notification")
            if self.user_id:
                send_review_notification(
                    supabase=self.supabase,
                    user_id=self.user_id,
                    original_file_name=self.original_file_name,
                    chunk_count=len(chunks),
                    source_label=self.source_label or "",
                    summary="",
                    success=True,
                    doc_id=self.upload_id,
                )

            self.logger.info(
                "[file-pipeline] done — upload_id=%s chunks=%d",
                self.upload_id, len(upserted),
            )

            return jsonify(with_correlation_id({
                "status":            "success",
                "upload_id":         self.upload_id,
                "chunks_upserted":   len(upserted),
                "extraction_tokens": usage["input_token_count"],
                # "embedding_tokens":  batch_result["total_input_tokens"],
            }, self.correlation_id)), 200
        except Exception as e:
            self.logger.error(f"[file-pipeline] error: {e}")
            raise e
