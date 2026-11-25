# ---------------------------------------------------------------------------
# constants.py
# ---------------------------------------------------------------------------
# Central place for every magic value used across the pipeline.
# Import from here rather than scattering literals throughout the codebase.
# ---------------------------------------------------------------------------

# ---------------------------------------------------------------------------
# Storage
# ---------------------------------------------------------------------------

# Default R2 bucket name — can be overridden via R2_BUCKET_NAME env var.
from enum import StrEnum


BUCKET_ID = "rc-knowledge-source"

# ---------------------------------------------------------------------------
# Gemini AI models
# ---------------------------------------------------------------------------

# Model used for structured knowledge extraction (JSON mode).
EXTRACTION_MODEL = "gemini-3.5-flash"

# Model used for generating 768-dimensional embedding vectors.
EMBEDDING_MODEL = "gemini-embedding-2"

# Model used for plain-English document summarisation (same fast model as extraction).
SUMMARY_MODEL = EXTRACTION_MODEL

# ---------------------------------------------------------------------------
# OpenAI backup extraction
# ---------------------------------------------------------------------------
# When Gemini stays overloaded after its in-request retry ladder is exhausted
# (429 RESOURCE_EXHAUSTED / 503 "high demand"), extraction fails over to OpenAI
# so a single provider's outage does not block indexing. Backup only — Gemini
# remains the primary path and OpenAI is called solely on a transient Gemini
# failure. Override the model per-deployment with OPENAI_EXTRACTION_MODEL.
OPENAI_EXTRACTION_MODEL = "gpt-4o"

# ---------------------------------------------------------------------------
# Embedding
# ---------------------------------------------------------------------------

# Must match the vector(768) column type on knowledge_document_chunks.embedding in the DB.
KNOWLEDGE_EMBEDDING_DIM = 768

# ---------------------------------------------------------------------------
# Cloudflare Browser Rendering (REFLINK scraping)
# ---------------------------------------------------------------------------

# Read timeout for the /markdown call. Cloudflare's own browser timeout is 60s,
# so waiting longer than that only delays the fallback.
BROWSER_RENDERING_TIMEOUT_SECONDS = 60

# Total attempts (1 = no retry). A second attempt covers a 429 from the
# per-account request-rate limit and transient 5xx; more than that would push
# the webhook past Cloud Run's request budget before extraction even starts.
BROWSER_RENDERING_MAX_ATTEMPTS = 2

# Pause before the retry above.
BROWSER_RENDERING_RETRY_DELAY_SECONDS = 5

# ---------------------------------------------------------------------------
# Text limits
# ---------------------------------------------------------------------------

# Maximum characters sent to Gemini for summarisation.
# The opening section of any document is sufficient for a representative summary
# and avoids hitting context-window limits on large files.
SUMMARY_TEXT_MAX_CHARS = 20_000

# Maximum characters of scraped page text kept on the REFLINK anchor row for
# diagnostics (uploaded_content.scrape.text). Enough to hold a typical rendered
# business site whole; longer pages are truncated with truncated=true so the
# record never silently misleads. This is a debugging snapshot, not an input to
# retrieval — nothing reads it back.
SCRAPE_SNAPSHOT_MAX_CHARS = 50_000

# ---------------------------------------------------------------------------
# Supported file extensions
# ---------------------------------------------------------------------------

# Only files with these extensions will be processed. Images are extracted via
# Gemini vision (see gemini_extractor.run_knowledge_extraction_from_image).
# Legacy binary .doc/.ppt/.xls/.rtf are rejected at upload by the dashboard, so
# they never reach here. Must stay in sync with CLOUD_RUN_SUPPORTED_EXTENSIONS
# in workers/rc-knowledge-index-trigger/src/index.ts.
SUPPORTED_EXTENSIONS = {
    ".md",
    ".txt",
    ".csv",
    ".xlsx",
    ".pdf",
    ".docx",
    ".pptx",
    ".png",
    ".jpg",
    ".jpeg",
    ".webp",
    ".gif",
}

# Image extensions → the MIME type passed to the Gemini File API.
IMAGE_MIME_BY_EXTENSION = {
    ".png": "image/png",
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".webp": "image/webp",
    ".gif": "image/gif",
}

# ---------------------------------------------------------------------------
# Job status enum values
# Must match the `status_enum` defined in the Supabase DB schema.
# Used on the knowledge_document_chunks.job_status column.
# ---------------------------------------------------------------------------


class JobStatus(StrEnum):
    PENDING = "PENDING"        # Job created and waiting to start
    PROCESSING = "PROCESSING"  # Job is currently being processed
    SUCCESS = "SUCCESS"       # Job completed successfully
    FAILED = "FAILED"         # Job failed during processing


# AI family enum values.
# Must match the `ai_family_enum` defined in the Supabase DB schema.
AI_FAMILY_GEMINI = "GEMINI"
AI_FAMILY_OPENAI = "OPENAI"

# ---------------------------------------------------------------------------
# Approval status enum values
# Must match the `approval_status` enum defined in the Supabase DB schema.
# ---------------------------------------------------------------------------


class ApprovalStatus(StrEnum):
    PROCESSING = "PROCESSING"  # Initial state while the pipeline runs
    WAITING = "WAITING"        # Processing succeeded — awaiting human review
    APPROVED = "APPROVED"      # Reviewer approved the chunk
    REJECTED = "REJECTED"      # Reviewer rejected the chunk
    ERROR = "ERROR"            # Processing pipeline failed
    # RETIRED — never written, never read. Platform-side takedown lives on
    # knowledge_document_chunks.is_admin_approved (boolean, admin app only);
    # approval_status is the ingestion lifecycle only. Listed so the enum stays
    # a faithful mirror of the DB type, which still carries the dead label
    # (Postgres cannot drop an enum value).
    SUSPENDED_BY_ADMIN = "SUSPENDED_BY_ADMIN"

# ---------------------------------------------------------------------------
# Supabase Realtime notification channel config
# Must match the channel the frontend subscribes to in the dashboard.
# Channel format: room/<userId>/knowledge_doc_upload
# ---------------------------------------------------------------------------


KNOWLEDGE_NOTIFY_CHANNEL_PREFIX = "room"
KNOWLEDGE_NOTIFY_CHANNEL_SUFFIX = "knowledge_doc_upload"

# Broadcast event name the frontend listens for on the user's channel.
KNOWLEDGE_NOTIFY_EVENT = "knowledge_doc_processed"

# ---------------------------------------------------------------------------
# JSON schema enforced by the Gemini API via responseSchema.
# Defines the exact shape of the extraction output so the parser can trust
# the structure without needing defensive checks on every field.
#
# Shape: { "chunks": [ { content, content_type, image_url?, cta_url? } ] }
# ---------------------------------------------------------------------------

# Passed to response_json_schema (not response_schema).
KNOWLEDGE_EXTRACTION_JSON_SCHEMA = {
    "type": "object",
    "required": ["chunks"],
    "properties": {
        "chunks": {
            "type": "array",
            "items": {
                "type": "object",
                "required": ["content", "content_type"],
                "properties": {
                    "content": {"type": "string"},
                    "content_type": {"type": "string"},
                    "image_url": {"type": "string"},
                    "cta_url": {"type": "string"},
                },
            },
        },
    },
}

# OpenAI structured-output ("strict" json_schema) variant of the schema above.
# OpenAI's strict mode requires `additionalProperties: false` and every property
# listed in `required`, so the optional image_url/cta_url are made nullable
# (["string", "null"]) instead of omitted — the parser treats null as absent.
OPENAI_KNOWLEDGE_EXTRACTION_JSON_SCHEMA = {
    "type": "object",
    "additionalProperties": False,
    "required": ["chunks"],
    "properties": {
        "chunks": {
            "type": "array",
            "items": {
                "type": "object",
                "additionalProperties": False,
                "required": ["content", "content_type", "image_url", "cta_url"],
                "properties": {
                    "content": {"type": "string"},
                    "content_type": {"type": "string"},
                    "image_url": {"type": ["string", "null"]},
                    "cta_url": {"type": ["string", "null"]},
                },
            },
        },
    },
}


# ---------------------------------------------------------------------------
# Upload kind enum values
# Defines the source/type of knowledge content being submitted.
# ---------------------------------------------------------------------------

# class UploadKind(StrEnum):
#     FILE_UPLOAD = "file_upload"    # Content uploaded as a file
#     TEXT_TRAINING = "text_training"  # Content entered manually as text
#     REF_LINK = "ref_link"          # Content imported from a reference URL/link


# ---------------------------------------------------------------------------
# Knowledge document tag enum values
# Used to classify the type/category of stored knowledge content.
# ---------------------------------------------------------------------------

class KnowledgeDocTag(StrEnum):
    FILE = "FILE"          # Uploaded file document
    REFLINK = "REFLINK"    # Content sourced from a reference link / URL
    CTA_LINK = "CTA_LINK"  # Action button (label + target); not indexed
    TEXT = "TEXT"          # Plain text content
    FAQ = "FAQ"            # Manually-typed Q&A pair
    FAQ_FILE = "FAQ_FILE"  # FAQ document upload — Q&A pairs extracted server-side
    IMAGE = "IMAGE"        # Image-based content
    PROMO = "PROMO"        # Promotional / marketing content


# ---------------------------------------------------------------------------
# Shared extraction system instruction
# Used by both run_knowledge_extraction (text) and
# run_knowledge_extraction_from_pdf (native PDF bytes) so the same prompt
# is applied regardless of the input modality.
# ---------------------------------------------------------------------------
