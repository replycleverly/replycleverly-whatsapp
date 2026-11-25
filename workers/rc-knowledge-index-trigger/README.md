# rc-knowledge-index-trigger

Server-side knowledge indexing trigger: **R2 object-create event → Cloudflare
Queue → this worker → Cloud Run `knowledge-doc-handler` webhook.**

This is the ONLY indexer for "Files"-dropzone uploads (`doc_tag=FILE`) — every
accepted type is extracted via Cloud Run: `.md .txt .csv .xlsx .pdf .docx .pptx`
plus images (`.png .jpg .jpeg .webp .gif`, read by Gemini vision). Indexing
starts the moment the file lands in R2 — the uploader can close the tab or lose
connectivity without stranding the upload in PENDING. Dedicated Image-tab
uploads (`doc_tag=IMAGE`) and extension-less objects are acked untouched. The
client-side indexer and its `POST /api/ai/train` fallback have been removed.

## Flow

```
dashboard upload ──► R2 bucket, key knowledge/<team>/... (PUT)
                     (prod: rc-uploads-prod · staging: rc-uploads-qa —
                      whatever the dashboard's R2_BUCKET_NAME points at)
                          │  event notification (object-create, prefix knowledge/)
                          ▼
              queue rc-knowledge-source-events-{production,staging}
                          │  consumer
                          ▼
                 this worker
                   1. filter: create actions + supported extensions
                   2. look up uploaded_knowledge_files by file_path (doc_id)
                      └─ row not there yet? retry in 15s (DB insert races the PUT)
                   3. skip if job_status PROCESSING/SUCCESS (idempotent)
                   4. POST {doc_id, file_path, uploaded_kind}
                      + x-webhook-key  ──►  Cloud Run /api/webhook/knowledge-upload
                          │
                          ▼
        Cloud Run: download from R2 → Gemini extraction/chunking →
        upsert knowledge_document_chunks (idempotent on file_ref_id+chunk_index)
        → mark uploaded_knowledge_files SUCCESS → bell notification
```

Retry semantics: missing row → 15s delay; Cloud Run 5xx / network error → 60s
delay; Cloud Run 4xx → ack (permanent — the row is already marked FAILED with
the reason). After `max_retries` (8) the message drops — since the dashboard
indexer deliberately skips Cloud-Run-owned extensions, a dropped message
leaves the upload PENDING. If that ever matters in practice, attach a
dead-letter queue (`"dead_letter_queue"` in the consumer config) and alert on
it.

## One-time setup

Production only — the staging equivalents are in the next section. The queue
must exist BEFORE the first deploy: `wrangler deploy` refuses to publish a
consumer bound to a queue that is not there ("Queue ... does not exist"), and
the deploy workflow does not create it.

```bash
npm install

# 1. Queue fed by the bucket notification (name must match wrangler.jsonc)
npx wrangler queues create rc-knowledge-source-events-production

# 2. R2 event notification on the PRODUCTION knowledge bucket. Use the bucket
#    the dashboard's production R2_BUCKET_NAME points at, and keep the prefix —
#    uploads land under knowledge/<team>/{files,images}/ (lib/knowledge/storage.ts).
npx wrangler r2 bucket notification create rc-uploads-prod \
  --event-type object-create \
  --prefix knowledge/ \
  --queue rc-knowledge-source-events-production

# 3. Secrets. SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY and WEBHOOK_SECRET_KEY are
#    pushed by the deploy workflow from the GitHub environment — set them here
#    only for a local/manual deploy. CLOUD_RUN_URL is ALWAYS manual: production
#    has no `vars` entry for it, so without this secret the worker has no URL.
npx wrangler secret put CLOUD_RUN_URL --env=   # https://<service>.a.run.app

# 4. Deploy. --env= (empty) targets the top-level config = production; with
#    several environments defined, omitting the flag only warns.
npx wrangler deploy --env=
```

### Staging

Staging deploys as a separate worker (`rc-knowledge-index-trigger-staging`,
`--env=staging` in `wrangler.jsonc`) with its own queue. One-time setup before
the first staging deploy:

```bash
npx wrangler queues create rc-knowledge-source-events-staging

# Notification on the STAGING knowledge bucket (rc-uploads-qa today)
npx wrangler r2 bucket notification create rc-uploads-qa \
  --event-type object-create \
  --prefix knowledge/ \
  --queue rc-knowledge-source-events-staging
```

Staging needs no `CLOUD_RUN_URL` secret: its URL is a `vars` entry in the
`staging` environment of `wrangler.jsonc`, re-applied on every deploy. Point
staging at a new Cloud Run service by editing that value, not with
`wrangler secret put` — a var of the same name overwrites the secret anyway.

## Deploys (CI)

`.github/workflows/deploy-knowledge-worker.yml`:

- **production** — auto on every push to `master` touching this directory.
- **staging** — manual dispatch from any branch (pick the branch in the
  "Use workflow from" dropdown).

The workflow pushes `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY` and
`WEBHOOK_SECRET_KEY` from the matching GitHub environment's secrets on every
deploy. It does **not** manage `CLOUD_RUN_URL`: production takes it from a
manually set secret (`wrangler secret put CLOUD_RUN_URL --env=`) after the Cloud Run
service is deployed — that deploy workflow prints the URL in its job summary —
and staging takes it from the `vars` entry in `wrangler.jsonc`.

Neither environment's queue or R2 notification is created by CI. A deploy into
an account missing them fails at the queue-consumer check, before the script is
uploaded; see "One-time setup" above.

## Notes

- `doc_id` in the webhook payload is the **`uploaded_knowledge_files.id`**
  (the mirror row) — that is what the Cloud Run file path expects; it resolves
  team/user/doc_tag from that row itself.
- Only `doc_tag=FILE` rows are processed; `doc_tag=IMAGE` (dedicated Image tab)
  is acked untouched so its typed metadata flow is never overwritten.
- Keep `CLOUD_RUN_SUPPORTED_EXTENSIONS` in `src/index.ts` in sync with
  `SUPPORTED_EXTENSIONS` in `cloud-run/knowledge-doc-handler/modules/constants.py`.
