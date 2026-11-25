# rc-knowledge-link-refresh

Daily ref-link re-crawl scheduler: **Cron Trigger (07:00 UTC == 10:00 UTC+3) →
batched loop over the dashboard's `/api/cron/refresh-knowledge-links`
endpoint.**

Customers add knowledge URLs (doc_tag `REFLINK`). Cloud Run crawls each URL once
at add time and extracts it into knowledge chunks — but websites change (prices,
branches, hours, policies). This worker re-runs that crawl every day so the
extracted knowledge stays current. All the crawl/extract logic lives in Cloud
Run (`cloud-run/knowledge-doc-handler`); the worker and the dashboard endpoint
only *drive* the re-index.

## Flow

```
Cron Trigger 07:00 UTC (10:00 UTC+3)
        │
        ▼
this worker ──► POST {APP_URL}/api/cron/refresh-knowledge-links?limit=50         (batch 1)
            ──► POST …?limit=50&cursor=<last anchor id>                          (batch 2)
            ──► …repeat until the response says done: true
                or the 10-minute run budget is hit (leftovers roll to tomorrow)
```

The endpoint selects the **live** ref-link anchor rows only —
`doc_tag = 'REFLINK'` **AND** `file_ref_id IS NULL` (the URL anchor, not its
extracted child chunks) **AND** `is_deleted = false` **AND** `is_active = true` —
paginates them by id, and for each hands the anchor back to the Cloud Run
knowledge-doc-handler webhook (`uploaded_kind = REFLINK`). Cloud Run re-scrapes
the page and upserts the anchor's child chunks in place
(idempotent on `(file_ref_id, chunk_index)`).

Why batches: each endpoint call re-triggers at most 50 anchors, keeping every
invocation inside Workers subrequest/duration limits no matter how many links a
tenant base has accumulated. The endpoint paginates by anchor id so a link is
never re-triggered twice in one run, and re-crawls are idempotent so a run that
dies midway is simply repeated by the next day's trigger.

## Config

| Env         | `APP_URL`                       |
| ----------- | ------------------------------- |
| dev         | `https://replycleverly.xyz`     |
| staging     | `https://app.replycleverly.xyz` |
| production  | `https://app.replycleverly.com` |

### Secrets (`wrangler secret put`)

- `CRON_SECRET` — must match the dashboard's `CRON_SECRET` env. The endpoint
  refuses to run when it is unset, so the re-index can never be publicly
  triggered.

## Deploy

```bash
npm install
npm run deploy:staging      # or deploy:production
# one-time per environment:
wrangler secret put CRON_SECRET --env staging
```
