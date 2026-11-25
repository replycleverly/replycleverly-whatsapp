# ---------------------------------------------------------------------------
# gemini_extractor.py
# ---------------------------------------------------------------------------
# Dedicated Gemini layer for structured knowledge extraction.
#
# Uses response_mime_type="application/json" with a JSON schema so Gemini
# returns validated chunks containing content, content_type, and optional
# image_url / cta_url.
#
# Embedding and summarisation live in gemini.py — this module handles
# extraction only.
# ---------------------------------------------------------------------------

import io
import json
import logging
from typing import Any

from google.genai import types
from google.genai.types import FileState

from .constants import EXTRACTION_MODEL, KNOWLEDGE_EXTRACTION_JSON_SCHEMA
from .extraction_common import normalize_extracted_chunks
from .gemini import (
    _call_with_retry,
    _doc_tag_context,
    _get_client,
    _wait_for_file_active,
    is_transient_ai_error,
)
from .openai_extractor import (
    openai_extraction_available,
    run_openai_extraction,
    run_openai_extraction_from_image,
    run_openai_extraction_from_pdf,
)

logger = logging.getLogger(__name__)


def _build_extraction_system_instruction(
    extraction_system_instruction: str,
    doc_tag: str | None = None,
) -> str:
    """Combine doc-tag hint with a validated extraction system prompt."""
    if not isinstance(extraction_system_instruction, str) or not extraction_system_instruction.strip():
        raise RuntimeError(
            "Extraction system instruction must be a non-empty string")
    return _doc_tag_context(doc_tag) + extraction_system_instruction.strip()


def _parse_extraction_response(
    response,
) -> tuple[list[dict[str, Any]], dict[str, int]]:
    """
    Validate a raw Gemini extraction response and extract token usage.

    Returns:
        Tuple of validated chunk dicts and a usage dict with token counts.

    Raises:
        RuntimeError on empty output, invalid JSON, or safety blocks.
    """
    candidate = response.candidates[0] if response.candidates else None
    finish_reason = str(candidate.finish_reason) if candidate else "UNKNOWN"
    logger.info("[gemini-extractor] finish_reason=%s", finish_reason)

    if "MAX_TOKENS" in finish_reason:
        raise RuntimeError(
            "Extraction hit the output size limit. "
            "Try a shorter document or split large files into smaller uploads."
        )
    if "SAFETY" in finish_reason or "BLOCKLIST" in finish_reason:
        raise RuntimeError(
            "Extraction was blocked by safety filters. "
            "Try editing the document and retry."
        )

    raw_text = (response.text or "").strip()
    logger.info("[gemini-extractor] raw output length=%d", len(raw_text))
    if not raw_text:
        raise RuntimeError("Gemini returned no extraction output")

    try:
        payload = json.loads(raw_text)
    except json.JSONDecodeError as exc:
        raise RuntimeError(f"Gemini returned invalid JSON: {exc}") from exc

    raw_chunks = payload.get("chunks", [])
    if isinstance(raw_chunks, list):
        for index, chunk in enumerate(raw_chunks):
            logger.info(f"[gemini-extractor] raw_chunks Chunk {index}: {chunk}")

    validated = normalize_extracted_chunks(raw_chunks)

    logger.info("[gemini-extractor] produced %d valid chunk(s)",
                len(validated))

    meta = response.usage_metadata
    usage = {
        "input_token_count":    getattr(meta, "prompt_token_count", 0) or 0,
        "output_token_count":   getattr(meta, "candidates_token_count", 0) or 0,
        "thinking_token_count": getattr(meta, "thought_token_count", 0) or 0,
        "model":                EXTRACTION_MODEL,
        "ai_family":            "gemini",
    }
    logger.info(
        "[gemini-extractor] usage input=%d output=%d thinking=%d",
        usage["input_token_count"],
        usage["output_token_count"],
        usage["thinking_token_count"],
    )

    return validated, usage


def _extraction_config(system_instruction: str) -> types.GenerateContentConfig:
    """Build the shared GenerateContentConfig for JSON-mode extraction."""
    return types.GenerateContentConfig(
        system_instruction=system_instruction,
        response_mime_type="application/json",
        response_json_schema=KNOWLEDGE_EXTRACTION_JSON_SCHEMA,
        max_output_tokens=65_536,
    )


# ---------------------------------------------------------------------------
# OpenAI failover
# ---------------------------------------------------------------------------
# Gemini is the primary extractor. When it stays overloaded after the in-request
# retry ladder is exhausted (429 RESOURCE_EXHAUSTED / 503 "high demand" / other
# 5xx), extraction fails over to OpenAI instead of giving up — a single
# provider's outage no longer blocks indexing. Non-transient Gemini errors
# (bad request, safety block, bad key) are deterministic and are re-raised
# unchanged; OpenAI would fail the same way, so there is nothing to gain.

def _with_openai_fallback(gemini_call, openai_call, *, label: str):
    """
    Run the Gemini extraction; on a transient overload, retry via OpenAI.

    If OpenAI is not configured, or the OpenAI backup ALSO fails, the ORIGINAL
    transient Gemini error is raised — the webhook then leaves the row retryable
    (is_transient_ai_error) so the queue redelivers, exactly as before this
    backup existed. A backup outage must never turn a retryable Gemini overload
    into a permanent FAILED.
    """
    try:
        return gemini_call()
    except Exception as exc:
        if not is_transient_ai_error(exc):
            raise
        if not openai_extraction_available():
            logger.warning(
                "[extractor] Gemini overloaded on %s and no OpenAI backup "
                "configured; leaving retryable: %s", label, exc)
            raise
        logger.warning(
            "[extractor] Gemini overloaded on %s (%s) — failing over to OpenAI backup",
            label, exc)
        try:
            chunks, usage = openai_call()
            logger.info(
                "[extractor] OpenAI backup succeeded for %s (%d chunk(s))",
                label, len(chunks))
            return chunks, usage
        except Exception as backup_exc:
            logger.error(
                "[extractor] OpenAI backup also failed for %s: %s "
                "(re-raising original Gemini overload so the run stays retryable)",
                label, backup_exc)
            raise exc


def run_knowledge_extraction(
    document_text: str,
    doc_tag: str | None = None,
    extraction_system_instruction: str = "",
) -> tuple[list[dict[str, Any]], dict[str, int]]:
    """
    Structured knowledge extraction for non-PDF, non-image files (plain text,
    CSV, XLSX, Markdown). Gemini primary, OpenAI backup on overload.
    """
    return _with_openai_fallback(
        lambda: _gemini_run_knowledge_extraction(
            document_text, doc_tag, extraction_system_instruction),
        lambda: run_openai_extraction(
            document_text, doc_tag, extraction_system_instruction),
        label="text extraction",
    )


def run_knowledge_extraction_from_pdf(
    pdf_bytes: bytes,
    doc_tag: str | None = None,
    extraction_system_instruction: str = "",
) -> tuple[list[dict[str, Any]], dict[str, int]]:
    """
    Structured extraction from a native PDF. Gemini primary, OpenAI backup on
    overload (both read the PDF natively — no local OCR).
    """
    return _with_openai_fallback(
        lambda: _gemini_run_knowledge_extraction_from_pdf(
            pdf_bytes, doc_tag, extraction_system_instruction),
        lambda: run_openai_extraction_from_pdf(
            pdf_bytes, doc_tag, extraction_system_instruction),
        label="pdf extraction",
    )


def run_knowledge_extraction_from_image(
    image_bytes: bytes,
    mime_type: str,
    doc_tag: str | None = None,
    extraction_system_instruction: str = "",
) -> tuple[list[dict[str, Any]], dict[str, int]]:
    """
    Structured extraction from an image via vision. Gemini primary, OpenAI
    backup on overload.
    """
    return _with_openai_fallback(
        lambda: _gemini_run_knowledge_extraction_from_image(
            image_bytes, mime_type, doc_tag, extraction_system_instruction),
        lambda: run_openai_extraction_from_image(
            image_bytes, mime_type, doc_tag, extraction_system_instruction),
        label="image extraction",
    )


def _gemini_run_knowledge_extraction(
    document_text: str,
    doc_tag: str | None = None,
    extraction_system_instruction: str = "",
) -> tuple[list[dict[str, Any]], dict[str, int]]:
    """
    Send document text to Gemini for structured knowledge extraction.

    Use for non-PDF files (plain text, CSV, XLSX, Markdown).
    For PDF files use run_knowledge_extraction_from_pdf instead.
    """
    client = _get_client()

    logger.info(
        "[gemini-extractor] text extraction model=%s text_len=%d doc_tag=%s",
        EXTRACTION_MODEL, len(document_text), doc_tag,
    )

    system_instruction = _build_extraction_system_instruction(
        extraction_system_instruction=extraction_system_instruction,
        doc_tag=doc_tag,
    )

    response = _call_with_retry(
        client.models.generate_content,
        model=EXTRACTION_MODEL,
        contents=document_text[:900_000],
        config=_extraction_config(system_instruction),
    )

    return _parse_extraction_response(response)


def _gemini_run_knowledge_extraction_from_pdf(
    pdf_bytes: bytes,
    doc_tag: str | None = None,
    extraction_system_instruction: str = "",
) -> tuple[list[dict[str, Any]], dict[str, int]]:
    """
    Upload a PDF to the Gemini File API, then run structured extraction.

    The uploaded file is deleted immediately after the model response.
    """
    client = _get_client()

    logger.info(
        "[gemini-extractor] pdf extraction model=%s pdf_bytes=%d doc_tag=%s",
        EXTRACTION_MODEL, len(pdf_bytes), doc_tag,
    )

    uploaded_file = client.files.upload(
        file=io.BytesIO(pdf_bytes),
        config={"mime_type": "application/pdf"},
    )
    logger.info("[gemini-extractor] pdf uploaded name=%s", uploaded_file.name)

    _wait_for_file_active(client, uploaded_file.name)

    try:
        system_instruction = _build_extraction_system_instruction(
            extraction_system_instruction=extraction_system_instruction,
            doc_tag=doc_tag,
        )

        response = _call_with_retry(
            client.models.generate_content,
            model=EXTRACTION_MODEL,
            contents=[uploaded_file],
            config=_extraction_config(system_instruction),
        )
    finally:
        try:
            client.files.delete(name=uploaded_file.name)
            logger.info("[gemini-extractor] deleted file name=%s",
                        uploaded_file.name)
        except Exception as del_exc:
            logger.warning(
                "[gemini-extractor] failed to delete file %s: %s",
                uploaded_file.name, del_exc,
            )

    return _parse_extraction_response(response)


def _gemini_run_knowledge_extraction_from_image(
    image_bytes: bytes,
    mime_type: str,
    doc_tag: str | None = None,
    extraction_system_instruction: str = "",
) -> tuple[list[dict[str, Any]], dict[str, int]]:
    """
    Upload an image to the Gemini File API, then run structured extraction so
    Gemini reads menus/catalogs/screenshots/photos via vision.

    Mirrors the PDF path — the model reads the file natively (no local OCR) and
    the upload is deleted after the response.
    """
    client = _get_client()

    logger.info(
        "[gemini-extractor] image extraction model=%s image_bytes=%d mime=%s doc_tag=%s",
        EXTRACTION_MODEL, len(image_bytes), mime_type, doc_tag,
    )

    uploaded_file = client.files.upload(
        file=io.BytesIO(image_bytes),
        config={"mime_type": mime_type},
    )
    logger.info("[gemini-extractor] image uploaded name=%s", uploaded_file.name)

    _wait_for_file_active(client, uploaded_file.name)

    try:
        system_instruction = _build_extraction_system_instruction(
            extraction_system_instruction=extraction_system_instruction,
            doc_tag=doc_tag,
        )

        response = _call_with_retry(
            client.models.generate_content,
            model=EXTRACTION_MODEL,
            contents=[uploaded_file],
            config=_extraction_config(system_instruction),
        )
    finally:
        try:
            client.files.delete(name=uploaded_file.name)
            logger.info("[gemini-extractor] deleted file name=%s",
                        uploaded_file.name)
        except Exception as del_exc:
            logger.warning(
                "[gemini-extractor] failed to delete file %s: %s",
                uploaded_file.name, del_exc,
            )

    return _parse_extraction_response(response)
