# Knowledge Document Processor

A Flask webhook service that ingests knowledge documents, extracts structured content with Google Gemini (with an OpenAI backup when Gemini is overloaded), generates embeddings, and persists results to Supabase. Designed to run on **Google Cloud Run** with files served from **Cloudflare R2**.

[![Supabase](https://img.shields.io/badge/Supabase-3ECF8E?style=for-the-badge&logo=supabase&logoColor=white)](https://supabase.com)
[![Cloudflare R2](https://img.shields.io/badge/Cloudflare_R2-F38020?style=for-the-badge&logo=cloudflare&logoColor=white)](https://developers.cloudflare.com/r2/)
[![Google Cloud Run](https://img.shields.io/badge/Cloud_Run-4285F4?style=for-the-badge&logo=googlecloud&logoColor=white)](https://cloud.google.com/run)
[![Google Cloud](https://img.shields.io/badge/Google_Cloud-4285F4?style=for-the-badge&logo=googlecloud&logoColor=white)](https://cloud.google.com)
[![Google Gemini](https://img.shields.io/badge/Google_Gemini-8E75B2?style=for-the-badge&logo=googlegemini&logoColor=white)](https://ai.google.dev)
[![Python](https://img.shields.io/badge/Python-3776AB?style=for-the-badge&logo=python&logoColor=white)](https://www.python.org)
[![Flask](https://img.shields.io/badge/Flask-000000?style=for-the-badge&logo=flask&logoColor=white)](https://flask.palletsprojects.com)
[![Docker](https://img.shields.io/badge/Docker-2496ED?style=for-the-badge&logo=docker&logoColor=white)](https://www.docker.com)

## Overview

When a new row is created in Supabase (`knowledge_document_chunks`), this service receives a webhook and runs an extraction pipeline based on the upload kind:

| Kind | Handler | Description |
|------|---------|-------------|
| File upload | `FileKindHandler` | Download from R2, extract text, chunk with Gemini, embed, persist |
| Text training | `TextKindHandler` | Embed pre-supplied text directly |
| Reference link | `RefLinkHandler` | Render URL to Markdown, chunk with Gemini, persist |

Supported file types: `.md`, `.txt`, `.csv`, `.xlsx`, `.pdf`, `.docx`, `.pptx`.

## Architecture

```
Supabase (webhook) → Cloud Run (Flask) → R2 (file download)
                              │
                              └─ REFLINK: Cloudflare Browser Rendering (/markdown)
                                          └─(unset/failed)─▶ trafilatura ─▶ Gemini url_context
                              ↓
                Google Gemini (extract · summarise)  ──(overload)──▶  OpenAI (backup extract)
                              ↓
                        Supabase (chunks + embeddings + realtime notify)
```

### Website scraping ladder

Reference links are rendered, not just fetched. Cloudflare Browser Rendering
returns the whole page as Markdown — JS-rendered content, link targets and
document structure included — and the extraction prompt does the filtering of
navigation and footers. The lower rungs exist only so an unconfigured or
unreachable environment still indexes something:

| Rung | Used when | Trade-off |
|------|-----------|-----------|
| Browser Rendering `/markdown` | `CLOUDFLARE_ACCOUNT_ID` + `CLOUDFLARE_API_TOKEN` set | Full page, links preserved |
| trafilatura | Above unset or failed | Main-content only — drops contact panels, product grids, "getting here" blocks |
| Gemini `url_context` | Both above returned nothing | Model-mediated; verified via `url_retrieval_status` |

The rung that produced the text, and the text itself (capped, see
`SCRAPE_SNAPSHOT_MAX_CHARS`), are written to the anchor row's
`uploaded_content.scrape` so a missing fact can be traced to the site, the
scrape, or the model without re-crawling by hand.

## Tech Stack

| Layer | Technology |
|-------|------------|
| Runtime | Python 3.12, Flask, Gunicorn |
| Deployment | Docker → Google Cloud Run |
| AI | Google Gemini (`gemini-3.5-flash`, `gemini-embedding-2`), OpenAI (`gpt-4o`) backup extractor |
| Database | Supabase (Postgres + Realtime) |
| Object storage | Cloudflare R2 (input files) |
| Observability | Google Cloud Logging (auto-enabled on Cloud Run) |

## Getting Started

### Prerequisites

- Python 3.12+
- A Supabase project with the knowledge schema in place
- Cloudflare R2 bucket
- Google Gemini API key
- (Optional) OpenAI API key for backup extraction when Gemini is overloaded

### Local development

```bash
# 1. Install dependencies
pip install -r requirements.txt

# 2. Configure environment
cp env.example.md .env   # then fill in your values

# 3. Run the dev server
FLASK_DEBUG=true flask run
```

The app listens on `http://localhost:5000` by default.

### Docker

```bash
docker build -t knowledge-processor .
docker run -p 8080:8080 --env-file .env knowledge-processor
```

## Environment Variables

See [`env.example.md`](env.example.md) for the full list. Key variables:

| Variable | Purpose |
|----------|---------|
| `WEBHOOK_SECRET_KEY` | Shared secret for `x-webhook-key` header auth |
| `GEMINI_KEY` | Google GenAI API key |
| `SUPABASE_URL` / `SUPABASE_SERVICE_ROLE_KEY` | Supabase connection |
| `R2_*` | Cloudflare R2 credentials and bucket |

## API

| Method | Path | Auth | Description |
|--------|------|------|-------------|
| `GET` | `/health` | — | Liveness check |
| `POST` | `/api/webhook/knowledge-upload` | `x-webhook-key` | Trigger document processing pipeline |

### Webhook payload (file upload)

```json
{
  "doc_id": "<uuid>",
  "file_path": "<r2-object-key>",
  "doc_tag": "FILE"
}
```

## Project Structure

```
app.py                  # Flask entry point & logging config
routes/
  health.py             # Health check endpoint
  webhook.py            # Knowledge upload webhook
modules/
  extractor.py          # Text extraction (.md .txt .csv .xlsx .pdf .docx .pptx)
  gemini_extractor.py   # Gemini structured extraction (primary) + OpenAI failover
  openai_extractor.py   # OpenAI backup extractor (text · pdf · image)
  extraction_common.py  # Provider-agnostic chunk normalisation
  r2_storage.py         # Cloudflare R2 download
  supabase_db.py        # Supabase queries & updates
  notifier.py           # Realtime notifications via Supabase
```

### Extraction failover

Gemini is the primary extractor. When it stays overloaded (429 `RESOURCE_EXHAUSTED`
/ 503 "high demand") after the in-request retry ladder in `modules/gemini.py` is
exhausted, `gemini_extractor` fails over to OpenAI (`modules/openai_extractor.py`)
for the same text / PDF / image call, so a single provider's outage does not
block indexing. The backup is best-effort:

- It runs **only** on a transient Gemini overload — deterministic errors (bad
  request, safety block, bad key) are re-raised unchanged.
- It runs **only** when `OPENAI_API_KEY` (or the legacy `OPENAI_KEY`) is configured;
  otherwise extraction behaves exactly as before (row left retryable, queue
  redelivers).
- If the OpenAI backup also fails, the **original** Gemini overload is re-raised
  so the row stays retryable rather than being marked permanently failed.

The credit ledger records the model/family that actually ran, so failover calls
are attributed to OpenAI rather than Gemini.
