# Knowledge embeddings → Cloudflare Workers AI `bge-m3` (1024-dim)

Knowledge chunk + query embeddings moved from Gemini `gemini-embedding-2`
(768-dim) to **Cloudflare Workers AI `@cf/baai/bge-m3`** (1024-dim,
multilingual — notably better Arabic recall). Embedding no longer runs in Cloud
Run or in Node; it runs on Cloudflare only.

## New shape

```
Upload / manual FAQ / typed text
   │
   ├─ Cloud Run extraction ──► upsert chunks (embedding = NULL)
   │                            └─ POST {doc_id} ─► rc-knowledge-embedder /embed
   │
   └─ Dashboard mutations ────► insert rows (embedding = NULL)
                                └─ POST {ids} ────► rc-knowledge-embedder /embed
                                                     └─ env.AI.run('@cf/baai/bge-m3')
                                                        → PATCH embedding back (1024-dim)

Query time (rc-widget-websocket): embedText(env.AI, query) → match_knowledge_chunks
```

Chunks are keyword-searchable immediately (hybrid retrieval's keyword leg); the
semantic vector lands a moment later when the embedder worker finishes. **No bulk
backfill** — existing rows re-embed as they are reprocessed/edited.

## Cutover order (do in this order)

1. **Deploy `rc-knowledge-embedder`** (`workers/rc-knowledge-embedder`):
   ```bash
   cd workers/rc-knowledge-embedder && npm install
   npx wrangler secret put SUPABASE_SERVICE_ROLE_KEY --env staging
   npx wrangler secret put WEBHOOK_SECRET_KEY        --env staging
   npx wrangler deploy --env staging
   ```
   Note the deployed URL.

2. **Apply the DB migration** `drizzle/knowledge_embedding_1024_bge_m3.sql`.
   It drops the HNSW index, retypes `embedding` → `vector(1024)` clearing all old
   vectors, and rebuilds the index. **On production**, build the index
   `CONCURRENTLY` off-peak (see the comment block in the migration) instead of the
   plain form.

3. **Deploy `rc-widget-websocket`** (adds the `AI` binding + bge-m3 query embed):
   ```bash
   cd workers/rc-widget-websocket && npx wrangler deploy --env staging
   ```
   (No new secret — the `AI` binding needs none. `wrangler types` will now include
   `AI: Ai`.)

4. **Point Cloud Run at the embedder** — set on the knowledge-doc-handler service:
   - `EMBEDDER_WORKER_URL` = the worker URL from step 1
   - (auth reuses the `WEBHOOK_SECRET_KEY` already in the service's env — it must
     equal the worker's `WEBHOOK_SECRET_KEY`)
   Redeploy the Cloud Run service.

5. **Point the dashboard at the embedder** — set in the dashboard env:
   - `EMBEDDER_WORKER_URL` (auth reuses the dashboard's existing `WEBHOOK_SECRET_KEY`)

6. **Old backfill crons are removed** — the `/api/cron/embedding-backfill` and
   `/api/cron/qdrant-sync` routes (and their libs) were deleted, since embedding
   now happens at ingest via the worker and there is no backfill. Remove any
   external schedules that still point at those paths (they now 404).

## Notes / rollback

- **Model lock-step:** the ingest embedder, the dashboard trigger, and the query
  embed MUST all use `@cf/baai/bge-m3` at 1024 dims. Changing one requires
  changing all and re-embedding.
- **Qdrant** retrieval mode is left disabled and its dashboard sync was removed
  (`qdrant-sync` route + `lib/knowledge/qdrant-sync.ts` + `lib/ai/qdrant.ts`
  deleted). pgvector is the active store, fed by the embedder worker. To bring
  Qdrant back, re-add a sync built on bge-m3 (1024) and recreate the collection
  at 1024 dims; the widget worker's Qdrant read path (`utils/qdrant.ts`) still
  exists behind `RETRIEVAL_MODE=qdrant`.
- **Untouched:** the semantic answer-cache / review path still uses Gemini
  768-dim on its own separate `vector(768)` table — do not conflate it with the
  knowledge column.
- **Cloud Run `embed_texts`** remains in `modules/gemini.py` but is no longer
  called (left in place intentionally).
- **Rollback:** revert this branch's embedding commits and restore the column to
  `vector(768)` (again clearing vectors, since spaces differ), then re-embed via
  the old path. There is no in-place downgrade — the vector spaces are
  incompatible.
```
