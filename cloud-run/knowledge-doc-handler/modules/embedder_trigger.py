"""Trigger the Cloudflare embedder worker after chunks are written.

Cloud Run no longer embeds chunks itself (Gemini's embedding endpoint was the
source of the 503 overloads). Instead, once a document's chunks are upserted
with embedding = NULL, we POST to the rc-knowledge-embedder worker, which embeds
them with Workers AI `@cf/baai/bge-m3` (1024-dim, multilingual) and writes the
vectors back.

Which rows to embed is the caller's choice, and the two shapes are NOT
interchangeable:

    trigger_embedding(doc_id)       -> the worker embeds every row whose
                                       file_ref_id = doc_id, i.e. the CHILD
                                       chunks an extraction produced. Right for
                                       FILE and REFLINK.
    trigger_row_embedding(row_id)   -> the worker embeds that row by id. Right
                                       for a kind that writes its text onto the
                                       upload row itself and produces no
                                       children — IMAGE (see image_kind_handler:
                                       a picture is one knowledge item).

Sending a parentless row through the first form asks for children that do not
exist: the worker finds nothing, answers 200, and the row keeps embedding = NULL
forever — invisible to vector retrieval, which filters on `embedding IS NOT
NULL`. That was live for images until 2026-09-12.

Best-effort and never raises: a failure here leaves the chunks keyword-only
(still searchable) and re-embeddable on the next trigger — it must never fail an
otherwise-successful extraction. Configure via env:

    EMBEDDER_WORKER_URL   - base URL of the deployed worker
                            (e.g. https://rc-knowledge-embedder-staging.<sub>.workers.dev)
    WEBHOOK_SECRET_KEY    - shared x-webhook-key; MUST equal the embedder worker's
                            WEBHOOK_SECRET_KEY (the same secret this service already
                            uses for its own inbound webhook auth)
"""

import json
import logging
import os
import urllib.error
import urllib.request

from .correlation import get_correlation_logger

logger = logging.getLogger(__name__)


def trigger_embedding(doc_id: str, correlation_id: str | None = None) -> None:
    """Ask the embedder worker to embed a document's extracted CHILD chunks.

    `doc_id` is the upload/file_ref id — the same value used as file_ref_id on
    the extracted chunk rows. For a kind that writes onto the upload row itself
    and produces no children, use `trigger_row_embedding` instead.
    """
    if not doc_id:
        get_correlation_logger(logger, correlation_id).warning(
            "[embedder-trigger] no doc_id; skipping")
        return
    _post_embed({"doc_id": doc_id}, subject=f"doc={doc_id}", correlation_id=correlation_id)


def trigger_row_embedding(row_id: str, correlation_id: str | None = None) -> None:
    """Ask the embedder worker to embed ONE row, addressed by its own id.

    For upload kinds that are a single knowledge item rather than a document to
    split: the extracted text lives on the upload row (file_ref_id IS NULL), so
    the worker's `ids` selector is the only one that can reach it.
    """
    if not row_id:
        get_correlation_logger(logger, correlation_id).warning(
            "[embedder-trigger] no row_id; skipping")
        return
    _post_embed({"ids": [row_id]}, subject=f"row={row_id}", correlation_id=correlation_id)


def _post_embed(payload: dict, subject: str, correlation_id: str | None = None) -> None:
    """POST a selector to the embedder worker. Best-effort; never raises.

    A failure leaves the rows keyword-only (still searchable) and re-embeddable
    on the next trigger — it must never fail an otherwise-successful extraction.
    """
    log = get_correlation_logger(logger, correlation_id)

    base = os.environ.get("EMBEDDER_WORKER_URL", "").strip().rstrip("/")
    key = os.environ.get("WEBHOOK_SECRET_KEY", "").strip()
    if not base or not key:
        # Not configured (e.g. local without the worker): chunks stay keyword-only
        # until the worker is wired up. Nothing else to do.
        log.warning(
            "[embedder-trigger] EMBEDDER_WORKER_URL/WEBHOOK_SECRET_KEY not set; "
            "skipping embed for %s (rows remain keyword-only)",
            subject,
        )
        return

    url = f"{base}/embed"
    headers = {
        "x-webhook-key": key,
        "Content-Type": "application/json",
        "User-Agent": "rc-knowledge-doc-handler/embedder-trigger",
        "X-RC-Source": "cloud-run-extraction",
    }
    if correlation_id:
        headers["X-Correlation-Id"] = correlation_id

    body = json.dumps(payload).encode("utf-8")
    req = urllib.request.Request(url=url, data=body, headers=headers, method="POST")

    try:
        # Short timeout: this only kicks off the embed; the worker does the work.
        with urllib.request.urlopen(req, timeout=15) as res:
            # The worker answers 200 even when it matched no rows, so log what it
            # actually did — `found=0` is the signature of a selector that points
            # at rows which do not exist.
            detail = res.read().decode("utf-8", errors="replace")[:300]
            log.info(
                "[embedder-trigger] triggered embed for %s status=%s %s",
                subject, res.status, detail,
            )
    except urllib.error.HTTPError as exc:
        detail = exc.read().decode("utf-8", errors="replace")[:300]
        log.error("[embedder-trigger] embed trigger rejected for %s: %s %s", subject, exc.code, detail)
    except Exception as exc:  # noqa: BLE001 — best-effort; never fail extraction
        log.error("[embedder-trigger] embed trigger failed for %s: %s", subject, exc)
