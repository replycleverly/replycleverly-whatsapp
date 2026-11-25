# ---------------------------------------------------------------------------
# gemini.py
# ---------------------------------------------------------------------------
# Google Gemini AI operations:
#   generate_summary                    — document summary for reviewers
#
# Structured knowledge extraction lives in gemini_extractor.py.
#
# Uses the `google-genai` Python SDK (package: google-genai).
# API key is read from GEMINI_KEY (preferred) or GEMINI_API_KEY (fallback).
# ---------------------------------------------------------------------------

from .constants import (
    EMBEDDING_MODEL,
    KNOWLEDGE_EMBEDDING_DIM,
    SUMMARY_MODEL,
    SUMMARY_TEXT_MAX_CHARS
)
from google.genai import types
import logging
import os
import random
import time

from google import genai
from google.genai.types import FileState

logger = logging.getLogger(__name__)


# Keys are lowercase; lookups normalise the incoming doc_tag with .lower() so the
# uppercase DB enum values (FILE, TEXT, FAQ, ...) match.
_DOC_TAG_HINTS: dict[str, str] = {
    "file":    "a general file upload (document, spreadsheet, or report)",
    "reflink": "a reference link — content scraped or summarised from an external URL",
    "text":    "plain-text training content entered directly by the user",
    "faq":     "a FAQ document — treat each Q&A pair as an individual chunk",
    "faq_file": (
        "a FAQ document upload — treat each question-and-answer pair as its own "
        "individual chunk, keeping the question and its answer together, and set "
        'every chunk\'s content_type to exactly "faq"'
    ),
    "image":   "image-based content (captions, alt-text, or embedded image descriptions)",
    "promo":   "promotional or marketing content (offers, campaigns, product highlights)",
}

def _doc_tag_context(doc_tag: str | None) -> str:
    """Return a hint string describing the document type for extraction prompts.

    Note: ref-link (website) uploads do NOT use this — they run their own
    dedicated extraction prompt (reflink_extraction_system_instruction.md) and
    pass doc_tag=None so nothing is prepended here.
    """
    if not doc_tag:
        return ""
    # doc_tag arrives as the uppercase DB enum value (FILE, TEXT, ...); normalise
    # before lookup so the lowercase-keyed hints match.
    key = doc_tag.strip().lower()
    hint = _DOC_TAG_HINTS.get(key)
    if not hint:
        return ""
    return f"\nDocument type: {hint}.\n"


# ---------------------------------------------------------------------------
# Helpers
# ---------------------------------------------------------------------------

def get_gemini_key() -> str:
    """
    Retrieve the Gemini API key from environment variables.

    Prefers GEMINI_KEY; falls back to GEMINI_API_KEY for older deployments
    that used the legacy variable name.

    Returns:
        The stripped API key string.

    Raises:
        RuntimeError if neither variable is set or both are blank.
    """
    key = os.environ.get("GEMINI_KEY") or os.environ.get("GEMINI_API_KEY")
    if not key or not key.strip():
        raise RuntimeError(
            "GEMINI_KEY (or GEMINI_API_KEY) environment variable is not configured"
        )
    return key.strip()


# ---------------------------------------------------------------------------
# Retry configuration
# ---------------------------------------------------------------------------
# Gemini's guidance for 429 RESOURCE_EXHAUSTED and 503 UNAVAILABLE ("this model
# is currently experiencing high demand") is: exponential back-off, WITH jitter,
# and a bounded attempt count — never retry 4xx client errors.
# https://ai.google.dev/gemini-api/docs/troubleshooting
#
# Retries are deliberately split across two layers:
#
#   1. SDK layer (_SDK_RETRY_OPTIONS below) — applies to EVERY call the client
#      makes: files.upload, files.get, generate_content. The SDK does NOT retry
#      unless retry_options is set (google/genai/_api_client.py: retry_args(None)
#      returns stop_after_attempt(1)), so before this the file-upload and
#      file-status polls had no protection at all against a 503 spike.
#   2. _call_with_retry — a slower outer loop around the model calls only, for
#      spikes that outlast the SDK's short ladder.
#
# The in-request budget is kept small on purpose (~45s of sleeping worst case,
# below the gunicorn worker timeout). Overloads that outlast it are handed back
# to the queue consumer (workers/rc-knowledge-index-trigger), which redelivers
# with its own exponential back-off — that is the durable, hours-long retry.

_SDK_RETRY_OPTIONS = types.HttpRetryOptions(
    attempts=3,          # including the initial call
    initial_delay=2.0,
    max_delay=20.0,
    exp_base=2.0,
    jitter=1.0,
    http_status_codes=[408, 429, 500, 502, 503, 504],
)


def _get_client() -> genai.Client:
    """
    Build and return a Google GenAI client using the configured API key.
    A new client is created per call; the SDK itself handles connection pooling.

    The client carries _SDK_RETRY_OPTIONS so transient 429/5xx responses are
    retried with jittered exponential back-off on every endpoint, not just the
    generate_content calls that go through _call_with_retry.
    """
    return genai.Client(
        api_key=get_gemini_key(),
        http_options=types.HttpOptions(retry_options=_SDK_RETRY_OPTIONS),
    )


# ---------------------------------------------------------------------------
# Retry helpers
# ---------------------------------------------------------------------------

_RETRYABLE_STATUS_CODES = frozenset({408, 429, 500, 502, 503, 504})
# Outer ladder, on top of the SDK's own retries. Jitter is added per attempt.
_RETRY_DELAYS = (5, 12)  # seconds — base delay before each outer retry
_RETRY_JITTER_RATIO = 0.5  # up to ±50% so concurrent uploads don't sync up


def is_transient_ai_error(exc: Exception) -> bool:
    """
    True when the exception is a transient Gemini API failure worth re-running.

    Covers rate limiting (429) and server-side/overload conditions (408, 5xx —
    notably the 503 UNAVAILABLE "model is currently experiencing high demand"
    response). Client errors such as 400 (bad request) and 403 (bad key) are
    deterministic and must NOT be retried.

    Callers outside this module use it to decide whether a failed pipeline run
    should be left retryable rather than marked permanently FAILED.
    """
    return _is_retryable(exc)


def _is_retryable(exc: Exception) -> bool:
    """Return True if the exception is a transient Gemini API error."""
    # google-genai raises APIError subclasses carrying the HTTP status on
    # `.code`; other clients (e.g. requests/httpx wrappers) use `.status_code`.
    for attr in ("code", "status_code"):
        status = getattr(exc, attr, None)
        if isinstance(status, int):
            return status in _RETRYABLE_STATUS_CODES

    # Fallback for exceptions that carry no structured status: match a leading
    # status code or an explicit RPC status name. The previous implementation
    # searched the whole message for "500"/"503"/… anywhere, which also matched
    # unrelated numbers (token counts, byte sizes) in permanent 400 errors and
    # made them retry pointlessly.
    msg = str(exc)
    if any(msg.lstrip().startswith(str(code)) for code in _RETRYABLE_STATUS_CODES):
        return True
    return any(
        status in msg
        for status in ("UNAVAILABLE", "RESOURCE_EXHAUSTED", "DEADLINE_EXCEEDED", "INTERNAL")
    )


def _retry_delay(attempt: int) -> float:
    """Base delay for `attempt` with random jitter applied (Gemini's advice)."""
    base = _RETRY_DELAYS[attempt]
    return base * (1 + random.uniform(-_RETRY_JITTER_RATIO, _RETRY_JITTER_RATIO))


def _call_with_retry(fn, *args, **kwargs):
    """
    Call fn(*args, **kwargs) with jittered back-off on transient errors.

    This is the OUTER layer — the SDK client already retries each call up to
    _SDK_RETRY_OPTIONS.attempts times with its own exponential back-off, so an
    exhausted call arriving here means the overload has persisted for several
    seconds. Two further attempts follow, ~5s and ~12s apart (±50% jitter).

    Any non-transient exception is re-raised immediately without retrying.
    """
    total_attempts = len(_RETRY_DELAYS) + 1
    for attempt in range(total_attempts):
        try:
            return fn(*args, **kwargs)
        except Exception as exc:
            if not _is_retryable(exc) or attempt == len(_RETRY_DELAYS):
                raise
            delay = _retry_delay(attempt)
            logger.warning(
                "[gemini] transient error (attempt %d/%d, retry in %.1fs): %s",
                attempt + 1, total_attempts, delay, exc,
            )
            time.sleep(delay)


def _wait_for_file_active(
    client: genai.Client,
    file_name: str,
    poll_interval: float = 2.0,
    max_wait: float = 120.0,
) -> None:
    """
    Poll the Gemini File API until the uploaded file reaches ACTIVE state.

    After client.files.upload() returns, the file may still be in PROCESSING
    state while Gemini validates and indexes it. Calling generate_content before
    the file is ACTIVE results in an error. This function blocks until the file
    is ready or a timeout/failure is detected.

    Args:
        client:        Authenticated GenAI client.
        file_name:     The name field of the uploaded file (e.g. "files/abc123").
        poll_interval: Seconds to wait between status checks. Default: 2.0.
        max_wait:      Maximum total seconds to wait before raising. Default: 120.0.

    Raises:
        RuntimeError if the file reaches FAILED state or the wait exceeds max_wait.
    """
    elapsed = 0.0

    while elapsed < max_wait:
        file = client.files.get(name=file_name)
        state = file.state

        logger.info(
            "[gemini] file status name=%s state=%s elapsed=%.1fs",
            file.name, state, elapsed,
        )

        if state == FileState.ACTIVE:
            # File is ready — proceed to generate_content
            return

        if state == FileState.FAILED:
            raise RuntimeError(
                f"Gemini File API processing failed for file '{file_name}'. "
                "The PDF may be corrupt or unsupported."
            )

        # File is still PROCESSING — wait and retry
        time.sleep(poll_interval)
        elapsed += poll_interval

    raise RuntimeError(
        f"Gemini File API file '{file_name}' did not become ACTIVE "
        f"within {max_wait:.0f}s. The file may be too large or the service is slow."
    )


# ---------------------------------------------------------------------------
# Embeddings
# ---------------------------------------------------------------------------

def embed_texts(texts: list[str]) -> list[list[float] | None]:
    """
    Embed chunk texts for pgvector search, aligned 1:1 with `texts`.

    Uses EMBEDDING_MODEL with task_type=RETRIEVAL_DOCUMENT and 768 dims — this
    MUST match how the widget worker embeds QUERIES (RETRIEVAL_QUERY, same model
    + dim) or cosine similarity is meaningless. Cosine is scale-invariant so no
    normalization is needed.

    ONE embed_content call PER text: the Gemini embedding endpoint returns a
    SINGLE embedding regardless of how many inputs you pass in `contents`, so a
    per-batch call would only ever populate the FIRST input and leave the rest
    None. Embedding each text on its own request keeps this correct and mirrors
    the dashboard (`embedText`, one per call) and the worker's single-query
    embed. Best-effort per text: a failed or malformed response leaves that one
    slot None — the chunk stays keyword-searchable and can be re-embedded later;
    indexing never hard-fails on a missing vector.
    """
    if not texts:
        return []
    client = _get_client()
    out: list[list[float] | None] = [None] * len(texts)
    for i, raw in enumerate(texts):
        text = (raw or "").strip()
        # The embedding API rejects empty inputs; skip empties (stay None).
        if not text:
            continue
        try:
            resp = _call_with_retry(
                client.models.embed_content,
                model=EMBEDDING_MODEL,
                contents=text,
                config=types.EmbedContentConfig(
                    task_type="RETRIEVAL_DOCUMENT",
                    output_dimensionality=KNOWLEDGE_EMBEDDING_DIM,
                ),
            )
            embeddings = getattr(resp, "embeddings", None) or []
            values = getattr(embeddings[0], "values", None) if embeddings else None
            if values and len(values) == KNOWLEDGE_EMBEDDING_DIM:
                out[i] = list(values)
            else:
                logger.warning(
                    "[gemini] embed_texts item %d returned no usable vector (stays keyword-only)", i)
        except Exception as exc:
            logger.error(
                "[gemini] embed_texts item %d failed (chunk stays keyword-only): %s", i, exc)
    return out


# ---------------------------------------------------------------------------
# Document summary
# ---------------------------------------------------------------------------

def generate_summary(extracted_text: str, doc_tag: str | None = None) -> str:
    """
    Generate a concise plain-English summary of the document using Gemini.

    Only the first SUMMARY_TEXT_MAX_CHARS characters are sent — the opening
    section of any document is representative enough for a summary and keeps
    the call fast and cheap by avoiding large context payloads.

    The summary is stored on the knowledge_document_chunks row so human reviewers can
    quickly understand what they are approving without reading the full document.

    Args:
        extracted_text: Full plain-text content of the uploaded file.

    Returns:
        A single paragraph (3–5 sentences, max 80 words) describing the document.

    Raises:
        RuntimeError if Gemini returns an empty response.
    """
    client = _get_client()

    # Truncate — the opening section is sufficient and keeps the call cheap
    truncated = extracted_text[:SUMMARY_TEXT_MAX_CHARS]

    logger.info("[gemini] summary model=%s input_len=%d doc_tag=%s",
                SUMMARY_MODEL, len(truncated), doc_tag)

    doc_type_hint = _doc_tag_context(doc_tag)

    response = _call_with_retry(
        client.models.generate_content,
        model=SUMMARY_MODEL,
        contents=truncated,
        config=types.GenerateContentConfig(
            system_instruction=(
                "You are summarising a document that has been uploaded to a "
                "knowledge base so a human reviewer can decide whether to approve it.\n"
                + doc_type_hint +
                "\nWrite a single paragraph (3–5 sentences, max 80 words) describing:\n"
                "- What type of document this is (menu, FAQ, policy, staff list, etc.)\n"
                "- What specific topics or items it covers\n"
                "- Any important details a reviewer should be aware of\n\n"
                "Be specific — mention actual topics found in the document, not generic "
                "phrases like 'various information'. No preamble, no heading, just the paragraph."
            ),
            max_output_tokens=256,
        ),
    )

    text = (response.text or "").strip()
    if not text:
        raise RuntimeError("Gemini returned an empty summary")

    return text


def read_url_via_gemini(url: str) -> str | None:
    """
    Bot-block / JS-render fallback URL reader.

    A plain HTTP fetch fails on two common cases: hosts that block non-browser
    clients (e.g. Cloudflare bot protection → 403) and single-page apps that
    return an almost-empty HTML shell. Gemini's url_context tool fetches AND
    renders the page server-side, so it captures content those miss.

    Returns the extracted plain text, or None when the page could not actually
    be retrieved — verified via url_retrieval_status so we never persist content
    the model may have fabricated for an unreachable page.
    """
    client = _get_client()
    prompt = (
        f"Read this web page: {url}\n\n"
        "Extract ONLY information that is ACTUALLY present on the page "
        "(services, products, menus, prices, hours, locations, policies, "
        "contact details, FAQs). Return clean plain text only — no commentary. "
        "CRITICAL: Do NOT invent, guess, or add anything that is not literally "
        "written on the page. If you cannot access or read the page, reply with "
        "exactly: NO_CONTENT"
    )

    try:
        response = _call_with_retry(
            client.models.generate_content,
            model=SUMMARY_MODEL,
            contents=prompt,
            config=types.GenerateContentConfig(
                temperature=0,
                tools=[types.Tool(url_context=types.UrlContext())],
            ),
        )
    except Exception as exc:
        logger.warning("[gemini] url_context read failed for %s: %s", url, exc)
        return None

    # Confirm the URL was genuinely fetched. If retrieval failed, the model may
    # have hallucinated content — discard it rather than poison the KB.
    candidate = (response.candidates or [None])[0]
    meta = getattr(candidate, "url_context_metadata", None) if candidate else None
    url_metadata = getattr(meta, "url_metadata", None) if meta else None
    retrieved = any(
        "SUCCESS" in str(getattr(m, "url_retrieval_status", "") or "")
        for m in (url_metadata or [])
    )
    if not retrieved:
        logger.warning("[gemini] url_context did not retrieve %s", url)
        return None

    text = (response.text or "").strip()
    if not text or text == "NO_CONTENT":
        return None
    return text
