# ---------------------------------------------------------------------------
# modules/text_kind_handler.py
# ---------------------------------------------------------------------------
# Processing pipeline for text-training and FAQ knowledge uploads.
#
# TEXT and FAQ content is entered directly by the user, so there is nothing to
# scrape or extract — NO AI is involved. The supplied text is stored verbatim on
# the knowledge_document_chunks row and the row is marked complete. Both kinds
# are treated as FAQ knowledge (extracted_content_type = "faq").
# ---------------------------------------------------------------------------

import logging
from flask import jsonify
from .constants import KnowledgeDocTag
from .correlation import get_correlation_logger, with_correlation_id
from .notifier import send_review_notification
from .supabase_db import store_direct_knowledge_content

logger = logging.getLogger(__name__)

# TEXT and FAQ uploads are both retrieved as FAQ knowledge.
TEXT_CONTENT_TYPE = "faq"


class TextKindHandler:
    """
    Processes a text-training / FAQ knowledge upload end-to-end.

    The user's text lives in the row's `content` column (the dashboard writes
    it there at insert time; uploaded_content only carries display metadata like
    {"title": "Knowledge text"}). A LEGACY dashboard contract stored the main
    text in uploaded_content.title instead — fall back to it when `content` is
    empty so old PENDING rows / re-triggers still process.

    No AI, no extraction, no prompt: the content is already provided by the user.
    We store it verbatim on the row with extracted_content_type = "faq" and mark
    the row SUCCESS/APPROVED so it goes live immediately and the dashboard
    indexing bar completes.

    NOTE: since the dashboard completes TEXT and manual-FAQ rows inline
    (APPROVED/SUCCESS at insert), this handler only runs for legacy rows that
    were left PENDING before that change, or manual re-triggers.
    """

    def __init__(
        self,
        supabase,
        doc_id: str,
        content_jsonb: dict,
        user_id: str | None,
        source_label: str | None,
        team_id: str | None,
        doc_tag: str | None = None,
        correlation_id: str | None = None,
        content: str | None = None,
    ):
        self.supabase = supabase
        self.doc_id = doc_id
        # Prefer the row's content column; fall back to the legacy
        # uploaded_content.title shape for rows written by old dashboard builds.
        self.text_content = (content or "").strip() or content_jsonb.get(
            "title", "")
        self.desc = content_jsonb.get("desc", "")
        self.user_id = user_id
        self.source_label = source_label if isinstance(
            source_label, str) and source_label.strip() else None
        self.team_id = team_id
        self.doc_tag = doc_tag or KnowledgeDocTag.TEXT
        self.correlation_id = correlation_id
        self.logger = get_correlation_logger(logger, correlation_id)

    def run(self):
        """Store the user's content directly (no AI) and mark the row complete."""

        if not self.text_content:
            raise RuntimeError(
                "Text training upload has no content to process")

        # Nothing to extract — the user typed this content. Store it as-is with
        # extracted_content_type = "faq" and mark the row live.
        self.logger.info(
            "[text-pipeline] storing user content directly (no AI) for doc_id=%s", self.doc_id)
        store_direct_knowledge_content(
            supabase=self.supabase,
            doc_id=self.doc_id,
            content=self.text_content.strip(),
            content_type=TEXT_CONTENT_TYPE,
            doc_tag=self.doc_tag,
        )

        self.logger.info("[text-pipeline] sending notification")
        display_name = self.desc or "Text training upload"
        if self.user_id:
            send_review_notification(
                supabase=self.supabase,
                user_id=self.user_id,
                original_file_name=display_name,
                chunk_count=1,
                source_label=self.source_label or "",
                summary="",
                success=True,
                doc_id=self.doc_id,
            )

        self.logger.info("[text-pipeline] done — doc_id=%s", self.doc_id)

        return jsonify(with_correlation_id({
            "status":          "success",
            "doc_id":          self.doc_id,
            "chunks_upserted": 1,
        }, self.correlation_id)), 200
