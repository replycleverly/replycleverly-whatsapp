# Environment Variables

Configuration reference for local development and deployment. Copy the [template](#env-template) at the bottom into a `.env` file in the project root.

> **Never commit `.env` to version control.** It may contain secrets.

## Setup

```bash
cp env.example.md .env   # or copy only the template block below
# Edit .env and fill in your values
```

The app loads `.env` automatically via `python-dotenv` when running locally. On Cloud Run, inject variables through the service configuration instead.

---

## Quick reference

| Variable | Required | Default | Used by |
|----------|----------|---------|---------|
| `FLASK_DEBUG` | No | `false` | Local Flask dev server |
| `ENABLE_CLOUD_LOGGING` | No | `false` | Structured GCP logging (local override) |
| `WEBHOOK_SECRET_KEY` | Yes | — | Webhook auth (`x-webhook-key` header) |
| `R2_S3_ENDPOINT_URL` | Yes* | — | Input file download |
| `R2_ACCESS_KEY` | Yes* | — | Input file download |
| `R2_ACCESS_KEY_SECRET` | Yes* | — | Input file download |
| `R2_BUCKET_NAME` | No | `rc-knowledge-source` | Input file download |
| `R2_REGION` | No | `auto` | Input file download |
| `GEMINI_KEY` | Yes | — | Extraction (embeddings moved to the embedder worker) |
| `GEMINI_API_KEY` | No | — | Alias for `GEMINI_KEY` |
| `OPENAI_API_KEY` | No¶ | — | Backup extraction when Gemini is overloaded |
| `OPENAI_KEY` | No | — | Legacy alias for `OPENAI_API_KEY` |
| `OPENAI_EXTRACTION_MODEL` | No | `gpt-4o` | Override the OpenAI backup model |
| `SUPABASE_URL` | Yes | — | Database & realtime |
| `SUPABASE_SERVICE_ROLE_KEY` | Yes | — | Database & realtime |
| `WIDGET_WORKER_URL` | No‡ | — | Refresh widget content-type cache |
| `RC_API_KEY` | No‡ | — | Refresh widget content-type cache |
| `EMBEDDER_WORKER_URL` | No§ | — | rc-knowledge-embedder base URL (triggers bge-m3 embedding) |
| `CLOUDFLARE_ACCOUNT_ID` | No† | — | Browser Rendering — website (REFLINK) scraping |
| `CLOUDFLARE_API_TOKEN` | No† | — | Browser Rendering — website (REFLINK) scraping |

\* Required for file-upload processing (R2 is the input download layer).  
‡ Optional but recommended: without both, the widget worker's per-team
  allowed-content-types cache is not refreshed after indexing, so a team's newly
  added content types are only picked up on the worker's own next cache miss.  
§ Optional but recommended: without it, extracted chunks are written keyword-only
  (embedding = NULL) and never gain a semantic vector — the rc-knowledge-embedder
  worker is what fills them. The `x-webhook-key` sent to the worker is the shared
  `WEBHOOK_SECRET_KEY` above (must equal the worker's `WEBHOOK_SECRET_KEY`).  
¶ Optional but recommended: the OpenAI backup only runs when Gemini stays
  overloaded (429/503) after its in-request retries. Without a key configured,
  extraction behaves exactly as before — the row is left retryable and the queue
  redelivers it. With a key, extraction fails over to OpenAI on the spot.  
† Strongly recommended in any deployed environment (both must be set, and the
  token needs the **Browser Rendering — Edit** permission). Without them, website
  scraping falls back to trafilatura, a main-content extractor that discards
  contact panels, "getting here" blocks and product grids and drops link
  targets — content the extractor then cannot recover.

---

## Application

### Flask

| Variable | Description |
|----------|-------------|
| `FLASK_DEBUG` | Set to `true` for hot-reload and the interactive debugger locally. Must be `false` or unset in production. |

### Logging

| Variable | Description |
|----------|-------------|
| `K_SERVICE` | Set automatically on Google Cloud Run. Enables Cloud Logging — do not set locally. |
| `ENABLE_CLOUD_LOGGING` | Set to `true` to use Google Cloud Logging outside Cloud Run (e.g. local testing against GCP). |

---

## Authentication

### Webhook

| Variable | Description |
|----------|-------------|
| `WEBHOOK_SECRET_KEY` | Shared secret callers must send in the `x-webhook-key` header. Generate with `openssl rand -hex 32`. |

---

## Storage

### Cloudflare R2 — input files

Primary download layer for incoming knowledge documents. S3-compatible API.

| Variable | Description |
|----------|-------------|
| `R2_S3_ENDPOINT_URL` | Account endpoint, e.g. `https://<account_id>.r2.cloudflarestorage.com` |
| `R2_ACCESS_KEY` | R2 API token access key ID |
| `R2_ACCESS_KEY_SECRET` | R2 API token secret |
| `R2_BUCKET_NAME` | Bucket containing uploaded documents |
| `R2_REGION` | Region identifier (`auto` for R2) |

---

## Scraping

### Cloudflare Browser Rendering — website (REFLINK) uploads

Primary scraper for reference links. Renders the page in headless Chrome and
returns Markdown, so JS-rendered pages, link targets (`mailto:`/`tel:`) and page
structure all survive into extraction. Filtering navigation and footers is the
extraction prompt's job — the scraper's job is to lose nothing.

Unset either variable and the pipeline degrades to trafilatura, then to Gemini
`url_context`.

| Variable | Description |
|----------|-------------|
| `CLOUDFLARE_ACCOUNT_ID` | Cloudflare account id (same account as R2) |
| `CLOUDFLARE_API_TOKEN` | The shared account API token — the same one the worker deploys use. It must include **Browser Rendering — Edit** on top of its wrangler permissions, or every render returns 403 and scraping falls through to trafilatura. |

---

## AI

### Google Gemini (primary)

| Variable | Description |
|----------|-------------|
| `GEMINI_KEY` | Google GenAI API key ([Google AI Studio](https://aistudio.google.com/app/apikey)) |
| `GEMINI_API_KEY` | Legacy alias — used only when `GEMINI_KEY` is unset |

### OpenAI (backup)

Failover extractor. Gemini is always tried first; OpenAI is invoked only when
Gemini stays overloaded (429 `RESOURCE_EXHAUSTED` / 503 "high demand") after its
in-request retry ladder is exhausted. When no key is set the backup is simply
skipped and the pipeline retries later exactly as before.

| Variable | Description |
|----------|-------------|
| `OPENAI_API_KEY` | OpenAI API key ([platform.openai.com](https://platform.openai.com/api-keys)) — the name the deploy workflow pushes, shared with the widget worker's secret |
| `OPENAI_KEY` | Legacy alias — used only when `OPENAI_API_KEY` is unset |
| `OPENAI_EXTRACTION_MODEL` | Override the backup model (default `gpt-4o`) |

---

## Database

### Supabase

| Variable | Description |
|----------|-------------|
| `SUPABASE_URL` | Project URL, e.g. `https://<project-ref>.supabase.co` |
| `SUPABASE_SERVICE_ROLE_KEY` | Service role key (server-side only — bypasses RLS) |

---

## `.env` template

Copy everything inside the block below into `.env` and replace the placeholder values.

```env
# --- Application ---
FLASK_DEBUG=false
# ENABLE_CLOUD_LOGGING=false

# --- Webhook auth ---
WEBHOOK_SECRET_KEY=your-webhook-secret-key-here

# --- Cloudflare R2 (input files) ---
R2_S3_ENDPOINT_URL=https://<account_id>.r2.cloudflarestorage.com
R2_ACCESS_KEY=your-r2-access-key-id
R2_ACCESS_KEY_SECRET=your-r2-secret-access-key
R2_BUCKET_NAME=rc-knowledge-source
R2_REGION=auto

# --- Cloudflare Browser Rendering (primary website scraper) ---
CLOUDFLARE_ACCOUNT_ID=your-cloudflare-account-id
CLOUDFLARE_API_TOKEN=your-cloudflare-api-token   # needs Browser Rendering:Edit

# --- Google Gemini (primary extractor) ---
GEMINI_KEY=your-gemini-api-key-here

# --- OpenAI (backup extractor — used only when Gemini is overloaded) ---
OPENAI_API_KEY=your-openai-api-key-here
# OPENAI_EXTRACTION_MODEL=gpt-4o

# --- Supabase ---
SUPABASE_URL=https://your-project-ref.supabase.co
SUPABASE_SERVICE_ROLE_KEY=your-service-role-secret-key-here

# --- Widget worker (refresh allowed content-types cache after indexing) ---
WIDGET_WORKER_URL=https://rc-widget-websocket.<your-workers-subdomain>.workers.dev
RC_API_KEY=your-rc-api-key-here

# --- Embedder worker (bge-m3 chunk embedding, triggered after extraction) ---
# Auth uses the shared WEBHOOK_SECRET_KEY above — no separate key needed.
EMBEDDER_WORKER_URL=https://rc-knowledge-embedder.<your-workers-subdomain>.workers.dev
```
