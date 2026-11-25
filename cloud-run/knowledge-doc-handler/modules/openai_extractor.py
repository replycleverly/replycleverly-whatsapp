# ---------------------------------------------------------------------------
# openai_extractor.py
# ---------------------------------------------------------------------------
# Backup structured-extraction layer, mirroring gemini_extractor's public API
# but backed by OpenAI. It is called ONLY as a failover: gemini_extractor tries
# Gemini first and, when Gemini stays overloaded after its retry ladder is
# exhausted (429/503), hands off to the run_openai_extraction_* functions here.
#
# Same contract as the Gemini layer: each function returns
#   (list[chunk_dict], usage_dict)
# where chunk_dict is {content, content_type, image_url?, cta_url?} and
# usage_dict carries input/output/thinking token counts plus the model used.
#
# Uses OpenAI structured outputs (response_format json_schema, strict) so the
# model returns a validated { "chunks": [...] } payload. The key is read from
# OPENAI_API_KEY (the name the deploy workflow pushes, shared with the widget
# worker) or the legacy OPENAI_KEY; when neither is set the
# backup is considered unavailable and gemini_extractor re-raises the original
# Gemini error instead of failing over.
# ---------------------------------------------------------------------------

import base64
import json
import logging
import os
from typing import Any

from .constants import (
    OPENAI_EXTRACTION_MODEL,
    OPENAI_KNOWLEDGE_EXTRACTION_JSON_SCHEMA,
)
from .extraction_common import normalize_extracted_chunks
from .gemini import _call_with_retry, _doc_tag_context

logger = logging.getLogger(__name__)

# Cap mirrors the Gemini text path (contents[:900_000]); keeps the prompt well
# inside the model context window without a hard failure on very large files.
_TEXT_INPUT_CHAR_LIMIT = 900_000

# Matches gemini_extractor's _extraction_config(max_output_tokens=65_536).
_MAX_OUTPUT_TOKENS = 16_384


def openai_extraction_available() -> bool:
    """True when an OpenAI key is configured, so failover is possible."""
    key = os.environ.get("OPENAI_API_KEY") or os.environ.get("OPENAI_KEY")
    return bool(key and key.strip())


def _get_openai_key() -> str:
    """Return the OpenAI API key, preferring OPENAI_API_KEY over OPENAI_KEY."""
    key = os.environ.get("OPENAI_API_KEY") or os.environ.get("OPENAI_KEY")
    if not key or not key.strip():
        raise RuntimeError(
            "OPENAI_API_KEY (or legacy OPENAI_KEY) environment variable is not configured"
        )
    return key.strip()


def _get_client():
    """
    Build an OpenAI client. Imported lazily so the dependency is only needed
    when the backup actually runs, not on every request that Gemini handles.

    max_retries=0 — retries are driven by the shared _call_with_retry ladder so
    back-off behaviour matches the Gemini layer exactly.
    """
    from openai import OpenAI  # Lazy import — only needed when failover fires

    return OpenAI(api_key=_get_openai_key(), max_retries=0)


def _build_system_instruction(
    extraction_system_instruction: str,
    doc_tag: str | None,
) -> str:
    """Combine the doc-tag hint with the validated extraction system prompt."""
    if not isinstance(extraction_system_instruction, str) or not extraction_system_instruction.strip():
        raise RuntimeError(
            "Extraction system instruction must be a non-empty string")
    return _doc_tag_context(doc_tag) + extraction_system_instruction.strip()


def _response_format() -> dict[str, Any]:
    """Strict json_schema response format enforcing the chunk shape."""
    return {
        "type": "json_schema",
        "json_schema": {
            "name": "knowledge_extraction",
            "strict": True,
            "schema": OPENAI_KNOWLEDGE_EXTRACTION_JSON_SCHEMA,
        },
    }


def _parse_response(response) -> tuple[list[dict[str, Any]], dict[str, int]]:
    """
    Validate an OpenAI chat-completion and return (chunks, usage).

    Raises:
        RuntimeError on refusal, truncation, empty output, or invalid JSON.
    """
    choice = response.choices[0] if response.choices else None
    finish_reason = getattr(choice, "finish_reason", "unknown") if choice else "unknown"
    logger.info("[openai-extractor] finish_reason=%s", finish_reason)

    message = getattr(choice, "message", None) if choice else None

    refusal = getattr(message, "refusal", None) if message else None
    if refusal:
        raise RuntimeError(f"OpenAI refused the extraction: {refusal}")

    if finish_reason == "length":
        raise RuntimeError(
            "Extraction hit the output size limit. "
            "Try a shorter document or split large files into smaller uploads."
        )

    raw_text = (getattr(message, "content", None) or "").strip()
    logger.info("[openai-extractor] raw output length=%d", len(raw_text))
    if not raw_text:
        raise RuntimeError("OpenAI returned no extraction output")

    try:
        payload = json.loads(raw_text)
    except json.JSONDecodeError as exc:
        raise RuntimeError(f"OpenAI returned invalid JSON: {exc}") from exc

    validated = normalize_extracted_chunks(payload.get("chunks", []))
    logger.info("[openai-extractor] produced %d valid chunk(s)", len(validated))

    meta = getattr(response, "usage", None)
    details = getattr(meta, "completion_tokens_details", None) if meta else None
    usage = {
        "input_token_count":    getattr(meta, "prompt_tokens", 0) or 0,
        "output_token_count":   getattr(meta, "completion_tokens", 0) or 0,
        "thinking_token_count": getattr(details, "reasoning_tokens", 0) or 0,
        "model":                OPENAI_EXTRACTION_MODEL,
        "ai_family":            "openai",
    }
    logger.info(
        "[openai-extractor] usage input=%d output=%d thinking=%d",
        usage["input_token_count"],
        usage["output_token_count"],
        usage["thinking_token_count"],
    )
    return validated, usage


def _complete(system_instruction: str, user_content: Any):
    """Run one structured chat completion through the shared retry ladder."""
    client = _get_client()
    return _call_with_retry(
        client.chat.completions.create,
        model=OPENAI_EXTRACTION_MODEL,
        messages=[
            {"role": "system", "content": system_instruction},
            {"role": "user", "content": user_content},
        ],
        response_format=_response_format(),
        max_tokens=_MAX_OUTPUT_TOKENS,
    )


def run_openai_extraction(
    document_text: str,
    doc_tag: str | None = None,
    extraction_system_instruction: str = "",
) -> tuple[list[dict[str, Any]], dict[str, int]]:
    """Backup for run_knowledge_extraction (plain text / CSV / XLSX / Markdown)."""
    logger.info(
        "[openai-extractor] text extraction model=%s text_len=%d doc_tag=%s",
        OPENAI_EXTRACTION_MODEL, len(document_text), doc_tag,
    )
    system_instruction = _build_system_instruction(
        extraction_system_instruction, doc_tag)
    response = _complete(system_instruction, document_text[:_TEXT_INPUT_CHAR_LIMIT])
    return _parse_response(response)


def run_openai_extraction_from_pdf(
    pdf_bytes: bytes,
    doc_tag: str | None = None,
    extraction_system_instruction: str = "",
) -> tuple[list[dict[str, Any]], dict[str, int]]:
    """
    Backup for run_knowledge_extraction_from_pdf.

    The PDF is sent inline as a base64 data URL file part so OpenAI reads it
    natively (text + layout), mirroring Gemini's native PDF handling.
    """
    logger.info(
        "[openai-extractor] pdf extraction model=%s pdf_bytes=%d doc_tag=%s",
        OPENAI_EXTRACTION_MODEL, len(pdf_bytes), doc_tag,
    )
    system_instruction = _build_system_instruction(
        extraction_system_instruction, doc_tag)
    encoded = base64.b64encode(pdf_bytes).decode("ascii")
    user_content = [
        {
            "type": "file",
            "file": {
                "filename": "document.pdf",
                "file_data": f"data:application/pdf;base64,{encoded}",
            },
        },
    ]
    response = _complete(system_instruction, user_content)
    return _parse_response(response)


def run_openai_extraction_from_image(
    image_bytes: bytes,
    mime_type: str,
    doc_tag: str | None = None,
    extraction_system_instruction: str = "",
) -> tuple[list[dict[str, Any]], dict[str, int]]:
    """
    Backup for run_knowledge_extraction_from_image.

    The image is sent inline as a base64 data URL so OpenAI reads
    menus/catalogs/screenshots via vision, mirroring the Gemini path.
    """
    logger.info(
        "[openai-extractor] image extraction model=%s image_bytes=%d mime=%s doc_tag=%s",
        OPENAI_EXTRACTION_MODEL, len(image_bytes), mime_type, doc_tag,
    )
    system_instruction = _build_system_instruction(
        extraction_system_instruction, doc_tag)
    encoded = base64.b64encode(image_bytes).decode("ascii")
    user_content = [
        {
            "type": "image_url",
            "image_url": {"url": f"data:{mime_type};base64,{encoded}"},
        },
    ]
    response = _complete(system_instruction, user_content)
    return _parse_response(response)
