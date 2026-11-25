# rc-audit-archive

Daily Cloudflare Cron Worker that archives the Enterprise audit trail from
Postgres to Cloudflare R2 as Apache Parquet.

## What it does

At **03:30 UTC** it loops the dashboard endpoint
`POST /api/cron/audit-archive?days=30&limit=5000` until `done: true`. Each call
(see `lib/audit/archive.ts` in the dashboard):

1. Selects the oldest `audit_events` rows older than 30 days.
2. Groups them by `team_id` + UTC day and writes one Parquet file per group to
   R2 at `audit-log/<team_id>/<YYYY>/<MM>/<YYYY-MM-DD>_<firstId>.parquet`, in the
   dashboard's **private** `R2_AUDIT_BUCKET_NAME` bucket (no custom domain, no
   r2.dev — never the public uploads bucket). If that setting is missing the
   endpoint returns 500 and nothing is deleted from Postgres.
3. Deletes the exported rows from Postgres (upload succeeds first, so a failed
   delete re-exports next run — never data loss).

This worker holds no DB or R2 credentials; it only triggers the endpoint.

## Config

`wrangler.jsonc` sets `APP_URL` per environment. Set the shared secret:

```bash
wrangler secret put CRON_SECRET --env production   # must match the dashboard's CRON_SECRET
```

**R2 credentials live on the dashboard**, not here — the endpoint does the
upload. Set these env vars on the dashboard deployment:

- `CF_ACCOUNT_ID` — Cloudflare account id
- `R2_ACCESS_KEY` / `R2_ACCESS_KEY_SECRET` — R2 API token
- `R2_BUCKET_NAME` — optional, defaults to `rc-uploads-prod`

## Deploy

```bash
npm install
npm run deploy:production   # or deploy:staging
```

## Manual run / test

```bash
curl -X POST -H "Authorization: Bearer $CRON_SECRET" \
  "$APP_URL/api/cron/audit-archive?days=30&limit=5000"
# → { ok, archived, files, done, tookMs, olderThanDays }
```
