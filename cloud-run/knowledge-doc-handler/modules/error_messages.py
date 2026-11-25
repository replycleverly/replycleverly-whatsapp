# ---------------------------------------------------------------------------
# error_messages.py
# ---------------------------------------------------------------------------
# Translates pipeline exceptions into copy that is safe to show a customer in
# the dashboard's "Why this failed" popover.
#
# Raw SDK errors must never reach the UI: they leak the provider's response
# object, model wording, and status enums, none of which mean anything to the
# person who uploaded a menu. The raw text is still persisted alongside the
# friendly line (error_details.detail) so support can debug from the row.
#
# Copy rules: no vendor or infrastructure names, no status codes, say what the
# customer should do next.
# ---------------------------------------------------------------------------

import re

# The handlers raise RuntimeError with copy that was already written for the
# customer (unsupported type, document too large, safety block, ...). Those pass
# through untouched — only machine-generated failures get translated.

BUSY_RETRYING = (
    "The document service is busy at the moment. This file is queued and will "
    "be processed automatically — no action needed."
)

BUSY_EXHAUSTED = (
    "The document service stayed busy and couldn't process this file. "
    "Please upload it again in a few minutes."
)

TIMED_OUT = (
    "This file took too long to process. Try uploading a smaller file, or "
    "split it into separate uploads."
)

GENERIC = "Couldn't process this file. Please try uploading it again."

# Status codes that mean "the service is overloaded / rate limited".
_BUSY_CODES = frozenset({429, 500, 502, 503})
# Status codes that mean "the request ran out of time".
_TIMEOUT_CODES = frozenset({408, 504})

# Signatures of a raw SDK / API error rather than handler-authored copy.
_RAW_ERROR_MARKERS = (
    "'error':",
    '"error":',
    "'status':",
    '"status":',
    "Traceback (most recent call last)",
)
_RAW_STATUS_NAMES = (
    "UNAVAILABLE",
    "RESOURCE_EXHAUSTED",
    "DEADLINE_EXCEEDED",
    "INTERNAL",
    "FAILED_PRECONDITION",
    "PERMISSION_DENIED",
    "INVALID_ARGUMENT",
)
_LEADING_STATUS_CODE = re.compile(r"^\s*[45]\d{2}\b")


def _status_code(exc: Exception) -> int | None:
    """HTTP status carried by the exception, if it has one."""
    for attr in ("code", "status_code"):
        value = getattr(exc, attr, None)
        if isinstance(value, int):
            return value
    match = _LEADING_STATUS_CODE.match(str(exc))
    return int(match.group().strip()) if match else None


def looks_like_raw_sdk_error(text: str) -> bool:
    """
    True when `text` is a machine-generated API error rather than customer copy.

    Used to decide whether a message can be shown as-is; the same heuristic is
    mirrored in the dashboard (components/ai-agent/knowledge-base/kb-utils.ts)
    so rows written before this translation existed are cleaned up on render.
    """
    if not text or not text.strip():
        return True
    if _LEADING_STATUS_CODE.match(text):
        return True
    if any(marker in text for marker in _RAW_ERROR_MARKERS):
        return True
    return any(name in text for name in _RAW_STATUS_NAMES)


def to_user_message(exc: Exception) -> str:
    """
    Return customer-facing copy for a pipeline exception.

    Handler-authored RuntimeError copy is returned unchanged; anything that
    looks like a raw SDK error is replaced with a plain-English equivalent
    chosen from the HTTP status where one is available.
    """
    status = _status_code(exc)
    if status in _TIMEOUT_CODES:
        return TIMED_OUT
    if status in _BUSY_CODES:
        return BUSY_RETRYING

    text = str(exc).strip()
    if looks_like_raw_sdk_error(text):
        # Unstructured overload wording (e.g. a stringified 503) still reads as
        # "busy" to the customer; everything else falls back to the generic line.
        if any(name in text for name in ("UNAVAILABLE", "RESOURCE_EXHAUSTED")):
            return BUSY_RETRYING
        if "DEADLINE_EXCEEDED" in text:
            return TIMED_OUT
        return GENERIC

    return text
