# ---------------------------------------------------------------------------
# routes/webhook.py
# ---------------------------------------------------------------------------
# Flask Blueprint for all webhook endpoints under /api/webhook/.
#
# Auth:
#   Every request to this blueprint is validated by require_webhook_key()
#   (registered via before_request) before the route handler runs.
#   The caller must include:  x-webhook-key: <WEBHOOK_SECRET_KEY env var>
#
# Endpoints:
#   POST /api/webhook/knowledge-upload
#       Triggered when a new knowledge_document_chunks row is created in Supabase.
#       Routes to FileKindHandler (file uploads) or TextKindHandler (text training)
#       based on the `kind` field in the payload.
# ---------------------------------------------------------------------------

import logging

from flask import Blueprint, jsonify, request

from modules.constants import SUPPORTED_EXTENSIONS, JobStatus, KnowledgeDocTag
from modules.content_type_refresh import refresh_team_content_types
from modules.correlation import ensure_correlation_id, get_correlation_logger, with_correlation_id
from modules.error_messages import to_user_message
from modules.extractor import get_file_extension
from modules.file_kind_handler import FileKindHandler
from modules.image_kind_handler import ImageKindHandler
from modules.gemini import is_transient_ai_error
from modules.middleware import require_webhook_key
from modules.notifier import send_review_notification
from modules.r2_storage import download_file as download_file_from_r2
from modules.supabase_db import (
    fetch_knowledge_doc_row,
    get_supabase_client,
    mark_knowledge_doc_processing,
    mark_knowledge_doc_retryable,
    update_knowledge_doc_error,
)
from modules.ref_link_handler import RefLinkHandler
from modules.text_kind_handler import TextKindHandler

# ---------------------------------------------------------------------------
# Blueprint definition
# ---------------------------------------------------------------------------

webhook_bp = Blueprint("webhook", __name__, url_prefix="/api/webhook")

logger = logging.getLogger(__name__)

# Authenticate every request before the route handler runs.
webhook_bp.before_request(require_webhook_key)


# ---------------------------------------------------------------------------
# Routes
# ---------------------------------------------------------------------------

@webhook_bp.route("/knowledge-upload", methods=["POST"])
def knowledge_upload():
    """
    POST /api/webhook/knowledge-upload

    Dispatches to FileKindHandler or TextKindHandler based on `kind`.

    Expected JSON body:
        File upload:
            { "doc_id": "<uuid>", "file_path": "<r2-path>", "doc_tag": "FAQ|FILE" }
        Text training:
            { "doc_id": "<uuid>", "doc_tag": "TEXT|REF" }

    Returns:
        200 + JSON on success.
        400 + JSON for validation errors or unsupported file types.
        500 + JSON for pipeline errors.
    """
    # -----------------------------------------------------------------------
    # Step 1: Parse and validate payload
    # -----------------------------------------------------------------------
    data = request.get_json(silent=True)
    correlation_id = ensure_correlation_id(data)
    correlation_logger = get_correlation_logger(logger, correlation_id)

    if not data:
        return jsonify(with_correlation_id({"status": "error", "message": "Request body must be JSON"}, correlation_id)), 400

    doc_id = data.get("doc_id")
    # doc_tag indicates the upload kind and is required for dispatch
    uploaded_kind = data.get("uploaded_kind")
    file_path = data.get("file_path")

    is_text_training = uploaded_kind == KnowledgeDocTag.TEXT
    is_ref_link = uploaded_kind == KnowledgeDocTag.REFLINK
    is_faq = uploaded_kind == KnowledgeDocTag.FAQ
    # FAQ document uploads (a spreadsheet/PDF whose Q&A pairs are extracted) are
    # always file uploads, so they flow through the file-upload branch below; the
    # dashboard's DB row carries doc_tag=FAQ_FILE, and its chunks are forced to
    # content_type "faq" in FileKindHandler.
    is_faq_file = uploaded_kind == KnowledgeDocTag.FAQ_FILE
    # Image-tab uploads are a file upload too, but they are NOT chunked — the
    # extraction is folded back onto the row that carries image_url. Checked
    # before the file branch below so they never reach FileKindHandler.
    is_image = uploaded_kind == KnowledgeDocTag.IMAGE
    is_file_upload = isinstance(file_path, str) and file_path.strip() != ""

    if not doc_id:
        return jsonify(with_correlation_id({"status": "error", "message": "Missing required field: 'doc_id'"}, correlation_id)), 400

    if not is_text_training and not is_ref_link and not is_faq and not is_faq_file and not is_image and not is_file_upload:
        return jsonify(with_correlation_id({"status": "error", "message": f"Unknown or missing 'uploaded_kind': {uploaded_kind!r}"}, correlation_id)), 400

    correlation_logger.info("[webhook] received doc_id=%s uploaded_kind=%s file_path=%s",
                            doc_id, uploaded_kind, file_path)

    supabase = get_supabase_client()

    # -----------------------------------------------------------------------
    # Step 2: Fetch the SOURCE knowledge_document_chunks row — the single
    # upload anchor (the uploaded_knowledge_files mirror table is gone).
    # Fail fast before any AI calls.
    # -----------------------------------------------------------------------
    try:
        doc_row = fetch_knowledge_doc_row(supabase, doc_id)
    except Exception as exc:
        correlation_logger.error("[webhook] doc row fetch failed: %s", exc)
        return jsonify(with_correlation_id({"status": "error", "message": str(exc)}, correlation_id)), 422

    user_id = doc_row.get("created_by")
    source_label = doc_row.get("source_label")
    team_id = doc_row.get("team_id")
    doc_tag = doc_row.get("doc_tag")

    row_file_path = doc_row.get("file_path")

    # IMAGE is dispatched ahead of the generic file branch: the picture is one
    # knowledge item written back onto this row, not a document to split into
    # child chunks (see ImageKindHandler).
    if is_image or doc_tag == KnowledgeDocTag.IMAGE:
        return _handle_image_upload(
            supabase=supabase,
            doc_id=doc_id,
            doc_row=doc_row,
            file_path=file_path or row_file_path,
            user_id=user_id,
            source_label=source_label,
            team_id=team_id,
            correlation_id=correlation_id,
        )

    if is_file_upload or row_file_path:
        file_path = file_path or row_file_path
        file_doc_tag = doc_tag or uploaded_kind

        # Idempotency guard — skip if already in progress or done
        current_status = doc_row.get("job_status")
        if current_status in (JobStatus.PROCESSING, JobStatus.SUCCESS):
            correlation_logger.info(
                "[webhook] idempotency skip doc_id=%s job_status=%s",
                doc_id, current_status,
            )
            return jsonify(with_correlation_id({
                "status": "skipped",
                "reason": current_status,
                "doc_id": doc_id,
            }, correlation_id)), 200

        # Mark PROCESSING before downloading / calling AI to block duplicate runs
        mark_knowledge_doc_processing(supabase, doc_id)

        # FILE_UPLOAD path — validate extension before downloading
        original_file_name = file_path.split("/")[-1]
        file_extension = get_file_extension(file_path)

        if file_extension not in SUPPORTED_EXTENSIONS:
            error_msg = (
                f"Unsupported file type '{file_extension}'. "
                f"Supported types: {', '.join(sorted(SUPPORTED_EXTENSIONS))}"
            )
            correlation_logger.warning("[webhook] %s", error_msg)
            update_knowledge_doc_error(supabase, doc_id, error_msg)
            if user_id:
                send_review_notification(
                    supabase, user_id, original_file_name,
                    chunk_count=0, source_label=source_label or "",
                    summary="", success=False, doc_id=doc_id,
                )
            return jsonify(with_correlation_id({"status": "error", "message": error_msg}, correlation_id)), 400

        return _handle_file_upload(
            supabase=supabase,
            doc_id=doc_id,
            file_path=file_path,
            file_extension=file_extension,
            original_file_name=original_file_name,
            user_id=user_id,
            source_label=source_label,
            team_id=team_id,
            doc_tag=file_doc_tag,
            correlation_id=correlation_id,
        )

    # -----------------------------------------------------------------------
    # Step 3: Dispatch to the appropriate handler
    # -----------------------------------------------------------------------
    if is_text_training or (is_faq and not is_file_upload):
        return _handle_text_training(
            supabase=supabase,
            doc_id=doc_id,
            doc_row=doc_row,
            user_id=user_id,
            source_label=source_label,
            team_id=team_id,
            doc_tag=uploaded_kind,
            correlation_id=correlation_id,
        )

    if is_ref_link:
        return _handle_ref_link(
            supabase=supabase,
            doc_id=doc_id,
            doc_row=doc_row,
            user_id=user_id,
            source_label=source_label,
            team_id=team_id,
            doc_tag=uploaded_kind,
            correlation_id=correlation_id,
        )

    return jsonify(with_correlation_id({"status": "error", "message": f"Unknown or missing 'uploaded_kind': {uploaded_kind!r}"}, correlation_id)), 400


# ---------------------------------------------------------------------------
# Dispatch helpers
# ---------------------------------------------------------------------------

def _handle_image_upload(
    supabase,
    doc_id: str,
    doc_row: dict,
    file_path: str | None,
    user_id: str | None,
    source_label: str | None,
    team_id: str | None,
    correlation_id: str | None = None,
):
    """Dispatch an Image-tab upload to the image pipeline."""
    correlation_logger = get_correlation_logger(logger, correlation_id)

    if not file_path:
        msg = "IMAGE row has no file_path to extract"
        correlation_logger.error("[webhook] %s doc_id=%s", msg, doc_id)
        update_knowledge_doc_error(supabase, doc_id, msg)
        return jsonify(with_correlation_id({"status": "error", "message": msg}, correlation_id)), 422

    # Idempotency guard — matches the file branch: never re-run vision for a
    # row already being processed or finished.
    current_status = doc_row.get("job_status")
    if current_status in (JobStatus.PROCESSING, JobStatus.SUCCESS):
        correlation_logger.info(
            "[webhook] idempotency skip doc_id=%s job_status=%s", doc_id, current_status)
        return jsonify(with_correlation_id({
            "status": "skipped",
            "reason": current_status,
            "doc_id": doc_id,
        }, correlation_id)), 200

    mark_knowledge_doc_processing(supabase, doc_id)

    original_file_name = file_path.split("/")[-1]
    handler = ImageKindHandler(
        supabase=supabase,
        doc_id=doc_id,
        doc_row=doc_row,
        file_path=file_path,
        file_extension=get_file_extension(file_path),
        original_file_name=original_file_name,
        user_id=user_id,
        source_label=source_label,
        team_id=team_id,
        correlation_id=correlation_id,
    )
    return handler.run()


def _handle_file_upload(
    supabase,
    doc_id: str,
    file_path: str,
    file_extension: str,
    original_file_name: str,
    user_id: str | None,
    source_label: str | None,
    team_id: str | None,
    doc_tag: str | None = None,
    correlation_id: str | None = None,
):
    correlation_logger = get_correlation_logger(logger, correlation_id)

    try:
        correlation_logger.info("[webhook] downloading file from Cloudflare R2")
        file_bytes = download_file_from_r2(file_path)

        handler = FileKindHandler(
            supabase=supabase,
            upload_id=doc_id,
            file_path=file_path,
            file_extension=file_extension,
            original_file_name=original_file_name,
            user_id=user_id,
            source_label=source_label,
            team_id=team_id,
            file_bytes=file_bytes,
            doc_tag=doc_tag,
            correlation_id=correlation_id,
        )
        response = handler.run()
        # Extraction succeeded and new content-typed chunks are committed —
        # rebuild the widget worker's stale allowed-content-types cache.
        refresh_team_content_types(team_id, correlation_id)
        return response

    except Exception as exc:
        # Transient Gemini overload (503 UNAVAILABLE "high demand", 429, other
        # 5xx): the in-request retries in modules/gemini.py are already
        # exhausted, but the run is still worth repeating later. Release the row
        # to PENDING and answer 503 — the queue consumer
        # (workers/rc-knowledge-index-trigger) redelivers the message with
        # exponential back-off and the whole pipeline runs again.
        #
        # This branch is file-uploads only: TEXT/REFLINK rows are handed off
        # directly by the dashboard (lib/knowledge/cloud-run.ts) with no
        # redelivery behind them, so for those a permanent FAILED is the honest
        # outcome — see _handle_text_training / _handle_ref_link.
        if is_transient_ai_error(exc):
            correlation_logger.warning(
                "[webhook] file pipeline hit a transient AI error; leaving retryable: %s",
                exc,
            )
            mark_knowledge_doc_retryable(
                supabase, doc_id, str(exc), user_message=to_user_message(exc))
            # No failure notification — the user is not being told about an
            # error we are still retrying.
            return jsonify(with_correlation_id({
                "status":  "retry",
                # Customer-facing copy; the queue consumer persists this verbatim
                # if it later runs out of retries, so it must not leak raw SDK text.
                "message": to_user_message(exc),
                "detail":  str(exc),
            }, correlation_id)), 503

        correlation_logger.error("[webhook] file pipeline failed: %s", exc)
        update_knowledge_doc_error(
            supabase, doc_id, str(exc), user_message=to_user_message(exc))
        if user_id:
            send_review_notification(
                supabase, user_id, original_file_name,
                chunk_count=0, source_label=source_label or "",
                summary="", success=False,
            )
        return jsonify(with_correlation_id({"status": "error", "message": str(exc)}, correlation_id)), 500


def _handle_ref_link(
    supabase,
    doc_id: str,
    doc_row: dict,
    user_id: str | None,
    source_label: str | None,
    team_id: str | None,
    doc_tag: str | None = None,
    correlation_id: str | None = None,
):
    correlation_logger = get_correlation_logger(logger, correlation_id)

    content_jsonb = doc_row.get("uploaded_content") or {}
    display_name = content_jsonb.get(
        "desc") or content_jsonb.get("url") or "Ref link upload"

    try:
        handler = RefLinkHandler(
            supabase=supabase,
            doc_id=doc_id,
            content_jsonb=content_jsonb,
            user_id=user_id,
            source_label=source_label,
            team_id=team_id,
            doc_tag=doc_tag,
            correlation_id=correlation_id,
        )
        response = handler.run()
        # Extraction succeeded and new content-typed chunks are committed —
        # rebuild the widget worker's stale allowed-content-types cache.
        refresh_team_content_types(team_id, correlation_id)
        return response

    except Exception as exc:
        correlation_logger.error("[webhook] ref-link pipeline failed: %s", exc)
        update_knowledge_doc_error(
            supabase, doc_id, str(exc), user_message=to_user_message(exc))
        if user_id:
            send_review_notification(
                supabase, user_id, display_name,
                chunk_count=0, source_label=source_label or "",
                summary="", success=False,
            )
        return jsonify(with_correlation_id({"status": "error", "message": str(exc)}, correlation_id)), 500


def _handle_text_training(
    supabase,
    doc_id: str,
    doc_row: dict,
    user_id: str | None,
    source_label: str | None,
    team_id: str | None,
    doc_tag: str | None = None,
    correlation_id: str | None = None,
):
    correlation_logger = get_correlation_logger(logger, correlation_id)

    content_jsonb = doc_row.get("uploaded_content") or {}
    display_name = content_jsonb.get("desc") or "Text training upload"

    try:
        handler = TextKindHandler(
            supabase=supabase,
            doc_id=doc_id,
            content=doc_row.get("content"),
            content_jsonb=content_jsonb,
            user_id=user_id,
            source_label=source_label,
            team_id=team_id,
            doc_tag=doc_tag,
            correlation_id=correlation_id,
        )
        response = handler.run()
        # Extraction succeeded and new content-typed chunks are committed —
        # rebuild the widget worker's stale allowed-content-types cache.
        refresh_team_content_types(team_id, correlation_id)
        return response

    except Exception as exc:
        correlation_logger.error("[webhook] text pipeline failed: %s", exc)
        update_knowledge_doc_error(
            supabase, doc_id, str(exc), user_message=to_user_message(exc))
        if user_id:
            send_review_notification(
                supabase, user_id, display_name,
                chunk_count=0, source_label=source_label or "",
                summary="", success=False,
            )
        return jsonify(with_correlation_id({"status": "error", "message": str(exc)}, correlation_id)), 500
