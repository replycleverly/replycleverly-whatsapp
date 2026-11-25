# rc-knowledge-embedder

Embeds knowledge chunks with **Cloudflare Workers AI `@cf/baai/bge-m3`**
(1024-dim, multilingual) and writes the vectors back to
`knowledge_document_chunks.embedding`.

**Cloud Run does not embed.** It extracts a document, upserts the chunks with
`embedding = NULL`, then POSTs `{ doc_id }` here; this worker embeds the
document's still-unembedded chunks and fills their vectors. Queries are embedded
with the **same** model in `rc-widget-websocket` — keep both on `@cf/baai/bge-m3`
at 1024 dims or cosine similarity breaks.

## Flow

```
Cloud Run knowledge-doc-handler
   extract → upsert chunks (embedding = NULL)
   └─ POST {doc_id} + x-webhook-key ─► this worker  /embed
                                          1. fetch chunks: file_ref_id=doc_id,
                                             embedding IS NULL, APPROVED, not deleted
                                          2. env.AI.run('@cf/baai/bge-m3', { text })
                                          3. PATCH embedding back (per chunk)
```

Idempotent: only `embedding IS NULL` rows are fetched, so a duplicate trigger
re-embeds nothing. Best-effort: a failed row/batch stays NULL (keyword-only) and
re-embeds on the next trigger — the endpoint never fails Cloud Run for a partial
embed (Cloud Run treats the call as fire-and-forget).

## Endpoints

- `POST /embed` — body `{ "doc_id": "<file_ref_id>" }`, header `x-webhook-key`.
- `GET /health` — `{ ok, model, dim }`.

## One-time setup

```bash
npm install

# Secrets (repeat with --env staging)
npx wrangler secret put SUPABASE_SERVICE_ROLE_KEY
npx wrangler secret put WEBHOOK_SECRET_KEY   # the shared x-webhook-key the callers send
# SUPABASE_URL is set as a secret by the deploy workflow (or set it manually)

npx wrangler deploy --env staging
```

After deploy, set the worker's URL as `EMBEDDER_WORKER_URL` on the Cloud Run
knowledge-doc-handler service and in the dashboard env (e.g.
`https://rc-knowledge-embedder-staging.<subdomain>.workers.dev`). Both callers
authenticate with the shared `WEBHOOK_SECRET_KEY` — the same value must be set as
this worker's `WEBHOOK_SECRET_KEY` secret.

## Notes

- The `AI` binding requires no secret; it bills Workers AI usage to the account.
- `@cf/baai/bge-m3` is multilingual (100+ languages) — chosen for Arabic recall.
- Dimension is fixed at 1024 to match the DB migration
  `drizzle/knowledge_embedding_1024_bge_m3.sql`.
