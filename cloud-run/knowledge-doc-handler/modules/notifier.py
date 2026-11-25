# ---------------------------------------------------------------------------
# notifier.py
# ---------------------------------------------------------------------------
# Post-processing notification flow for knowledge document uploads.
#
# send_review_notification performs two operations for every processed document:
#   1. Inserts a persistent row into user_notifications (bell icon, works offline).
#   2. Broadcasts a Supabase Realtime event (carrying doc_id + job_status) so
#      the dashboard flips that row's status pill live — SUCCESS or FAILED —
#      if the user is currently on the page. This replaces the old UI poller.
#
# Both operations are best-effort: errors are logged but never re-raised.
# The pipeline result (SUCCESS/ERROR) must not be affected by a notification
# failure after chunks have already been saved.
# ---------------------------------------------------------------------------

from .supabase_db import insert_user_notification
from .correlation import get_correlation_logger
from .constants import (
    ApprovalStatus,
    JobStatus,
    KNOWLEDGE_NOTIFY_CHANNEL_PREFIX,
    KNOWLEDGE_NOTIFY_CHANNEL_SUFFIX,
    KNOWLEDGE_NOTIFY_EVENT,
)
from supabase import Client
import json
import logging
import os
import urllib.error
import urllib.request
from typing import Optional

logger = logging.getLogger(__name__)


def send_review_notification(
    supabase: Client,
    user_id: str,
    original_file_name: str,
    chunk_count: int,
    source_label: str,
    summary: str,
    success: bool = True,
    doc_id: Optional[str] = None,
) -> dict:
    """
    Handle the complete post-processing notification flow.

    Performs two operations in sequence — both wrapped in individual try/except
    blocks so a failure in one does not prevent the other from running:

        1. DB persistence — inserts into user_notifications so the bell icon
           shows the request even when the user is offline.
        2. Realtime broadcast — POSTs to the Supabase Realtime REST API so the
           dashboard UI refreshes live if the user is currently on the page.

    The Realtime channel follows the pattern:
        room/<userId>/knowledge_doc_upload

    Args:
        supabase:           Service-role Supabase client (for the DB insert).
        user_id:            UUID of the user who uploaded the document.
        original_file_name: Display filename, e.g. "Doctor_List.xlsx".
        chunk_count:        Number of knowledge chunks extracted.
        source_label:       The source_label UUID for this chunk batch.
        summary:            Gemini-generated document summary.
        success:            True if processing succeeded; False if it errored.
        doc_id:             UUID of the knowledge_document_chunks SOURCE row.
                            Included in the broadcast payload so the dashboard
                            can flip the exact row's status pill live.

    Returns:
        Dict with:
            sent   (bool) — True only if both DB insert AND broadcast succeeded.
            reason (str | None) — Failure reason key if sent is False.
    """
    correlation_logger = get_correlation_logger(logger)

    # Build a single content object used by both the DB row and the broadcast
    # payload so the title/body are identical in both channels.
    if success:
        plural = "s" if chunk_count != 1 else ""
        content = {
            "title": "Document ready",
            "desc": (
                f'Your document "{original_file_name}" has been processed into '
                f"{chunk_count} knowledge chunk{plural} and is now active for your "
                f"AI agent.\n\nSummary: {summary}"
            ),
        }
        # Documents are auto-approved on success — no manual review step.
        broadcast_status = ApprovalStatus.APPROVED
    else:
        content = {
            "title": "Document processing failed",
            "desc": (
                f'Your document "{original_file_name}" could not be processed. '
                "Please check the file format and try again."
            ),
        }
        broadcast_status = ApprovalStatus.ERROR

    # -----------------------------------------------------------------------
    # Step 1: Persist notification to the database (best-effort)
    # -----------------------------------------------------------------------
    db_ok = False
    try:
        insert_user_notification(
            supabase, user_id, content, route_to="dashboard/ai-agent/documents")
        db_ok = True
    except Exception as exc:
        # Log and continue — a live broadcast may still update the UI
        correlation_logger.error(
            "[notify] user_notifications insert failed: %s", exc)

    # -----------------------------------------------------------------------
    # Step 2: Broadcast via Supabase Realtime REST API (best-effort)
    # -----------------------------------------------------------------------
    supabase_url = os.environ.get("SUPABASE_URL")
    service_key = os.environ.get("SUPABASE_SERVICE_ROLE_KEY")
    broadcast_ok = False

    if not supabase_url or not service_key:
        # Without these vars the broadcast URL cannot be constructed or authenticated
        correlation_logger.error(
            "[notify] missing SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY for broadcast")
    else:
        # Channel name must match the pattern the frontend subscribes to
        topic = (
            f"{KNOWLEDGE_NOTIFY_CHANNEL_PREFIX}/"
            f"{user_id}/"
            f"{KNOWLEDGE_NOTIFY_CHANNEL_SUFFIX}"
        )

        payload_bytes = json.dumps({
            "messages": [
                {
                    "topic": topic,
                    "event": KNOWLEDGE_NOTIFY_EVENT,
                    "payload": {
                        # doc_id + job_status let the dashboard flip the exact
                        # source row's pill live (SUCCESS or FAILED) instead of
                        # polling. Sent for BOTH outcomes.
                        "doc_id":          doc_id,
                        "job_status":      (
                            JobStatus.SUCCESS if success else JobStatus.FAILED
                        ),
                        "title":           content["title"],
                        "desc":            content["desc"],
                        "chunk_count":     chunk_count,
                        "source_label":    source_label,
                        "approval_status": broadcast_status,
                    },
                }
            ]
        }).encode("utf-8")

        base = supabase_url.rstrip("/")
        req = urllib.request.Request(
            url=f"{base}/realtime/v1/api/broadcast",
            data=payload_bytes,
            headers={
                "Authorization":  f"Bearer {service_key}",
                "apikey":         service_key,
                "Content-Type":   "application/json",
            },
            method="POST",
        )

        try:
            with urllib.request.urlopen(req) as res:
                # urllib raises HTTPError for non-2xx so reaching here means success
                broadcast_ok = True
                correlation_logger.info(
                    "[notify] broadcast sent status=%s", res.status)
        except urllib.error.HTTPError as exc:
            body = exc.read().decode("utf-8", errors="replace")
            correlation_logger.error(
                "[notify] broadcast RPC failed: %s %s", exc.code, body)
        except Exception as exc:
            correlation_logger.error(
                "[notify] broadcast request error: %s", exc)

    # -----------------------------------------------------------------------
    # Summarise the result for the caller
    # -----------------------------------------------------------------------
    sent = db_ok and broadcast_ok

    reason: Optional[str] = None
    if not sent:
        if not db_ok and not broadcast_ok:
            reason = "db_and_broadcast_failed"
        elif not db_ok:
            reason = "db_insert_failed"
        elif not supabase_url or not service_key:
            reason = "broadcast_missing_env"
        else:
            reason = "broadcast_failed"

    correlation_logger.info("[notify] sent=%s reason=%s", sent, reason)
    return {"sent": sent, "reason": reason}
