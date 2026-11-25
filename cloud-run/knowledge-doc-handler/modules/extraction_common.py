# ---------------------------------------------------------------------------
# extraction_common.py
# ---------------------------------------------------------------------------
# Provider-agnostic helpers shared by the Gemini (primary) and OpenAI (backup)
# extraction layers, so both return chunks in exactly the same shape.
#
# Kept in its own module to avoid a circular import: gemini_extractor imports
# openai_extractor for the failover, and both import the normalisation here.
# ---------------------------------------------------------------------------

import logging
from typing import Any

logger = logging.getLogger(__name__)


def optional_str(value: Any) -> str | None:
    """Return a stripped non-empty string or None (also collapses JSON null)."""
    if not isinstance(value, str) or not value.strip():
        return None
    return value.strip()


def normalize_extracted_chunks(raw_chunks: Any) -> list[dict[str, Any]]:
    """
    Validate and normalise the raw `chunks` array from an extraction response.

    Identical rules for every provider: drop non-dict / empty-content items,
    default a missing content_type to "faq" (the extracted_content_type column
    default), lower-case it, and coerce optional image_url/cta_url to a clean
    string or None.

    Raises:
        RuntimeError if `raw_chunks` is not a list.
    """
    if not isinstance(raw_chunks, list):
        raise RuntimeError('extraction response missing "chunks" array')

    validated: list[dict[str, Any]] = []
    for item in raw_chunks:
        if not isinstance(item, dict):
            continue

        content = item.get("content", "")
        if not isinstance(content, str) or not content.strip():
            continue

        content_type = item.get("content_type") or item.get("contentType")
        if not isinstance(content_type, str) or not content_type.strip():
            # Matches the knowledge_document_chunks.extracted_content_type
            # column default. 'faq' is the bucket the widget's classifier is
            # told covers everyday customer questions; 'general' is legacy.
            content_type = "faq"
        else:
            content_type = content_type.strip().lower()

        validated.append({
            "content": content.strip(),
            "content_type": content_type,
            "image_url": optional_str(item.get("image_url") or item.get("imageUrl")),
            "cta_url": optional_str(item.get("cta_url") or item.get("ctaUrl")),
        })

    return validated
