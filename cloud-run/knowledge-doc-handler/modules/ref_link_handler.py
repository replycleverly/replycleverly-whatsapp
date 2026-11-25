# ---------------------------------------------------------------------------
# modules/ref_link_handler.py
# ---------------------------------------------------------------------------
# Processes a ref_link knowledge upload by scraping the target URL with
# trafilatura, embedding the extracted text, and inserting knowledge chunks.
# ---------------------------------------------------------------------------

import logging
from pathlib import Path

import requests
import trafilatura
from flask import jsonify

from .browser_rendering import read_url_as_markdown
from .constants import EXTRACTION_MODEL, KnowledgeDocTag
from .correlation import get_correlation_logger, with_correlation_id
from .file_kind_handler import _validate_chunks
from .gemini import read_url_via_gemini
from .embedder_trigger import trigger_embedding
from .gemini_extractor import run_knowledge_extraction
from .notifier import send_review_notification
from .supabase_db import (
    log_ai_usage_to_credit_ledger,
    store_reflink_scrape_snapshot,
    update_knowledge_doc_success,
    upsert_knowledge_document_chunks_batch,
)

logger = logging.getLogger(__name__)


def _load_reflink_extraction_instruction() -> str:
    """Load the dedicated website extraction system prompt.

    Ref-link uploads are scraped WEBSITES and use their OWN extraction prompt —
    NOT the team/industry/default instruction resolved from the database. The
    prompt is tuned to split a site into content + content_type chunks (FAQs,
    branch details, policies, ...).
    """
    path = Path(__file__).with_name("reflink_extraction_system_instruction.md")
    text = path.read_text(encoding="utf-8").strip() if path.exists() else ""
    if not text:
        raise RuntimeError(
            "reflink_extraction_system_instruction.md is missing or empty")
    return text


class RefLinkHandler:
    """
    Processes a ref_link knowledge upload end-to-end.

    The URL arrives as a JSONB object on the source knowledge_document_chunks row
    (uploaded_content): { "title": "<target URL>", "desc": "<short description>" }.
    That source row is the URL "anchor" shown in the dashboard list.

    This mirrors the FILE pipeline: instead of vector-embedding the raw page, we
    ask Gemini to extract the site into one or more summarized chunks grouped by
    content_type, then store each summary in the `content` column of a child row
    (file_ref_id = the anchor's id). The answer widget retrieves reflink
    knowledge by extracted_content_type — NOT by vector similarity — so a single
    website naturally yields several content-type chunks.

    Steps:
        1. Fetch the page text (Browser Rendering → trafilatura → Gemini).
        2. Gemini structured extraction → summarized chunks grouped by content_type.
        3. Upsert the chunks as children of the anchor row (file_ref_id = doc_id).
        4. Mark the anchor row SUCCESS so the dashboard indexing bar completes.
        5. Send a success notification.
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
    ):
        self.supabase = supabase
        self.doc_id = doc_id
        # Kept whole so the scrape snapshot can be merged in without dropping
        # title/desc — the dashboard renders the URL item from them.
        self.content_jsonb = content_jsonb or {}
        self.url = content_jsonb.get("title", "").strip()
        self.correlation_id = correlation_id
        self.logger = get_correlation_logger(logger, correlation_id)
        self.logger.info("[ref-link-pipeline] initialized with url=%s doc_id=%s",
                         self.url, self.doc_id)
        self.desc = content_jsonb.get("desc", "")
        self.logger.info("[ref-link-pipeline] description: %s", self.desc)
        self.user_id = user_id
        self.source_label = (
            source_label if isinstance(
                source_label, str) and source_label.strip() else None
        )
        self.team_id = team_id
        self.doc_tag = doc_tag

    def _scrape(self) -> tuple[str, str]:
        """
        Fetch the page text. Returns (text, source) — source names the rung that
        produced it, and is recorded on the anchor row for diagnostics.

        Three rungs, best first:

        1. Cloudflare Browser Rendering → Markdown. Renders JS and converts the
           WHOLE page, keeping link targets and structure. Boilerplate filtering
           is left to the extraction prompt, which is written for it.
        2. Static fetch + trafilatura. Local/unconfigured fallback. Note this is
           a main-content extractor: it routinely discards contact panels,
           "getting here" blocks and product grids, and it drops hrefs — so it
           ranks BELOW rendering even though it usually "succeeds".
        3. Gemini url_context. Last resort for hosts that block both above.
        """
        self.logger.info("[ref-link-pipeline] scraping URL: %s", self.url)

        # 1. Cloudflare Browser Rendering (primary; None when unconfigured).
        markdown = read_url_as_markdown(self.url, self.correlation_id)
        if markdown and markdown.strip():
            self.logger.info(
                "[ref-link-pipeline] browser-rendering markdown %d chars",
                len(markdown))
            return markdown, "browser_rendering"

        # 2. Static fetch + trafilatura.
        text = None
        try:
            response = requests.get(
                self.url,
                headers={"User-Agent": "Mozilla/5.0"},
                timeout=20,
            )
            if response.status_code == 200:
                text = trafilatura.extract(
                    response.text,
                    url=self.url,
                    output_format="xml",
                    include_comments=False,
                    include_tables=True,
                    # Keep hrefs: mailto:/tel: targets are often the only place a
                    # site's contact details appear as text.
                    include_links=True,
                    # Prefer over-inclusion — a dropped block is unrecoverable
                    # downstream, whereas boilerplate is filtered by the prompt.
                    favor_recall=True,
                )
            else:
                self.logger.warning(
                    "[ref-link-pipeline] HTTP %s from %s — trying Gemini fallback",
                    response.status_code, self.url,
                )
        except requests.RequestException as exc:
            self.logger.warning(
                "[ref-link-pipeline] fetch failed for %s: %s — trying Gemini fallback",
                self.url, exc,
            )

        if text and text.strip():
            self.logger.info("[ref-link-pipeline] Extracted content: %s",
                             text[:200])
            return text, "trafilatura"

        # 3. The host blocked the fetch (e.g. Cloudflare bot protection) or the
        # page is JS-rendered and returned an empty shell. Gemini's url_context
        # tool fetches AND renders the page server-side.
        self.logger.info(
            "[ref-link-pipeline] static extraction empty — using Gemini url_context fallback for %s",
            self.url,
        )
        rendered = read_url_via_gemini(self.url)
        if rendered and rendered.strip():
            self.logger.info(
                "[ref-link-pipeline] Gemini fallback extracted %d chars", len(rendered))
            return rendered, "gemini_url_context"

        raise RuntimeError(
            f"Could not extract content from URL (browser rendering + static fetch "
            f"+ Gemini fallback all failed): {self.url}"
        )

    def run(self):
        """Scrape the URL, extract content-type chunks, persist, notify. Returns a Flask response tuple."""

        if not self.url:
            raise RuntimeError("ref_link upload has no URL to process")

        self.logger.info("[ref-link-pipeline] scraping url=%s doc_id=%s",
                         self.url, self.doc_id)
        text, scrape_source = self._scrape()
        self.logger.info("[ref-link-pipeline] scraped %d chars via %s",
                         len(text), scrape_source)

        # Record what the extractor is about to be given. Without this, a chunk
        # missing a fact cannot be traced to the scrape, the model, or the site.
        store_reflink_scrape_snapshot(
            supabase=self.supabase,
            doc_id=self.doc_id,
            uploaded_content=self.content_jsonb,
            text=text,
            source=scrape_source,
        )

        # Website extraction uses its OWN dedicated system prompt — NOT the
        # DB-resolved (team/industry/default) instruction. doc_tag=None so the
        # generic per-kind hint is not prepended. Gemini splits the page into
        # content + content_type chunks; the widget retrieves by
        # extracted_content_type (no vector embedding).
        self.logger.info(
            "[ref-link-pipeline] extracting structured content for doc_id=%s", self.doc_id)
        chunks, usage = run_knowledge_extraction(
            text,
            doc_tag=None,
            extraction_system_instruction=_load_reflink_extraction_instruction(),
        )
        if not chunks:
            raise RuntimeError("Gemini extraction returned no chunks for URL")
        self.logger.info("[ref-link-pipeline] %d chunk(s) extracted", len(chunks))

        # Token audit (credits=0 — indexing is not billed as a response).
        log_ai_usage_to_credit_ledger(
            supabase=self.supabase,
            team_id=self.team_id,
            input_tokens=usage.get("input_token_count", 0),
            output_tokens=usage.get("output_token_count", 0),
            # Reflect the model that actually ran (Gemini primary, OpenAI backup
            # on overload) so the ledger's family/model stay accurate.
            ai_model=usage.get("model") or EXTRACTION_MODEL,
            ai_family=usage.get("ai_family") or "gemini",
            ref_row_id=self.doc_id,
            metadata={"source_doc_id": self.doc_id, "url": self.url},
        )

        chunks = _validate_chunks(chunks, self.logger)
        if not chunks:
            raise RuntimeError("No valid chunks after validation")
        self.logger.info(
            "[ref-link-pipeline] %d chunk(s) passed validation", len(chunks))

        # Chunks are written with embedding = NULL (keyword-searchable). The
        # rc-knowledge-embedder worker (Workers AI bge-m3) embeds them off Cloud
        # Run, triggered after upsert below.
        # Persist the content-type chunks as children of the URL anchor row
        # (file_ref_id = doc_id). Idempotent on (file_ref_id, chunk_index), so a
        # re-index replaces the children cleanly. The anchor row is untouched here
        # (it has file_ref_id = NULL) and remains the URL item in the list.
        upserted = upsert_knowledge_document_chunks_batch(
            supabase=self.supabase,
            upload_id=self.doc_id,
            team_id=self.team_id,
            created_by=self.user_id,
            doc_tag=KnowledgeDocTag.REFLINK,
            source_label=self.source_label,
            file_path=None,
            chunks=[
                {
                    "chunk_index":         idx,
                    "content":             chunk["content"],
                    "content_type":        chunk.get("content_type"),
                    "image_url":           chunk.get("image_url"),
                    "cta_url":             chunk.get("cta_url"),
                    "embedding":           None,
                }
                for idx, chunk in enumerate(chunks)
            ],
        )
        self.logger.info(
            "[ref-link-pipeline] %d chunk row(s) upserted", len(upserted))

        # Kick off embedding on the Cloudflare worker (bge-m3). Best-effort.
        trigger_embedding(self.doc_id, self.correlation_id)

        # Mark the anchor row SUCCESS so the dashboard's indexing bar completes
        # (job_status=SUCCESS, approval_status=APPROVED).
        update_knowledge_doc_success(
            supabase=self.supabase,
            doc_id=self.doc_id,
            doc_tag=KnowledgeDocTag.REFLINK,
            embedding_metadata=None,
        )

        self.logger.info("[ref-link-pipeline] sending notification")
        display_name = self.desc or self.url
        if self.user_id:
            send_review_notification(
                supabase=self.supabase,
                user_id=self.user_id,
                original_file_name=display_name,
                chunk_count=len(upserted),
                source_label=self.source_label or "",
                summary="",
                success=True,
                doc_id=self.doc_id,
            )

        self.logger.info("[ref-link-pipeline] done — doc_id=%s chunks=%d",
                         self.doc_id, len(upserted))

        return jsonify(with_correlation_id({
            "status": "success",
            "doc_id": self.doc_id,
            "chunks_upserted": len(upserted),
        }, self.correlation_id)), 200
