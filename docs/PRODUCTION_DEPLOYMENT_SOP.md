# Production Migration & Deployment SOP

Standard operating procedure for migrating the database and deploying every
production surface of ReplyCleverly. Follow it top to bottom for a full release;
for a scoped change, run only the sections your diff touches — but always in the
order the sections appear.

> **Golden rule:** production only ever ships from **`master`**. Every deploy
> workflow guards on `github.ref == refs/heads/master` and refuses to run
> otherwise. Merge to `master` first, then deploy.

---

## 1. Production surfaces

A release can touch any subset of these. They are independent deploys with
independent triggers.

| # | Surface | What it is | How it deploys |
|---|---------|-----------|----------------|
| 1 | **Supabase Postgres** | Schema + platform seed data | SQL applied manually / via the baseline Action (§4) |
| 2 | **Next.js dashboard** | The web app (`app/`, `lib/`, …) | Hosted off-repo (Vercel-style host) — see §6 |
| 3 | `rc-widget-websocket` | Live-chat Worker (WebSockets, DOs, Hyperdrive, R2) | `Deploy widget websocket` |
| 4 | `rc-billing-cron` | Daily billing cron Worker | `Deploy billing cron` |
| 5 | `rc-audit-archive` | Daily audit-archive cron Worker | `Deploy audit archive` |
| 6 | `rc-webhook-consumer` | Outbound-webhook queue consumer | `Deploy webhook consumer` |
| 7 | `rc-knowledge-index-trigger` | R2→Cloud Run queue trigger Worker | `Deploy knowledge worker` |
| 8 | `rc-airbnb-email-ingest` | Airbnb review email Worker | `Deploy airbnb email ingest` |
| 9 | `knowledge-doc-handler` | Cloud Run doc-extraction service | `Deploy knowledge doc handler` |
| 10 | **Embeddable widget** | `script.js` + `frame.html` on the CDN | `Deploy widget script` |

Each Worker / Cloud Run / widget workflow auto-runs on **push to `master` that
touches its paths**, and also accepts a manual `workflow_dispatch`. The DB
baseline is **manual dispatch only** and has no push trigger.

---

## 2. Golden deploy order

Order matters because the surfaces share a database contract and share secrets.

1. **Database migration first** (§4). Schema must be ahead of, or compatible
   with, every consumer that reads it.
2. **Backward-compatible schema only in the same release as code.** If a change
   is destructive (drop/rename a column the running app or the chat Worker still
   reads), split it: ship code that tolerates both shapes → migrate → ship code
   that drops the old path. The chat Worker (`rc-widget-websocket`) runs its own
   SQL against the same DB — a schema change to agent/queue/conversation columns
   must land in the Worker's queries in the **same** release (see CLAUDE.md).
3. **Dashboard** (§6) — the primary reader/writer.
4. **Workers + Cloud Run + widget** (§7) — deploy the ones your diff touched.
   Push to `master` fans these out automatically by path.
5. **Post-deploy verification** (§8).

---

## 3. Pre-flight checklist

Do all of this **before** merging to `master`.

- [ ] Both local checks pass on the release branch:
      ```bash
      npx tsc --noEmit
      npx eslint <changed files>
      ```
- [ ] Any UI change was verified in the running app (`run-app-me` skill).
- [ ] Every new/changed SQL file has been dry-run somewhere non-production
      (local `supabase/postgres` container or the dev/staging project
      `eyimmgycowgjxqcsuftt`).
- [ ] Schema changes are backward-compatible with the currently-deployed code,
      **or** the release is explicitly sequenced (§2, item 2).
- [ ] If agent/queue/conversation columns changed, the matching queries in
      `workers/rc-widget-websocket` were updated in the same PR.
- [ ] New env vars / secrets are registered in **every** target that needs them
      *before* the code that reads them ships (§5).
- [ ] The PR is reviewed and approved. Merge to `master`.

---

## 4. Database migration

Schema changes go through the **Supabase CLI**, driven by the
`.github/workflows/supabase-migrations.yml` GitHub Action (`supabase db push`).
Every change is a file in `supabase/migrations/`; nothing is applied by hand in
the SQL editor or via the MCP `apply_migration` tool — a hand-applied change is
one the next environment silently misses.

Per-environment secret (Settings → Environments → `staging` | `production`):

- `DATABASE_URL` — **session mode, port 5432** (not the 6543 transaction
  pooler; DDL misbehaves there). The workflow rejects `:6543/`. The password must
  be **percent-encoded** inside the URL. Production falls back to the older
  `PRODUCTION_DATABASE_URL` secret if this is unset.
### 4a. First-time bootstrap (empty production database)

`supabase/migrations/20260821000000_production_baseline.sql` is a squashed
baseline that builds the entire schema from zero: a `supabase db dump` of
dev/staging plus the ten migrations that landed after that dump, plus the
platform reference data, and without the dev-only `affiliate` schema (see the
file header). It is
**one-shot** — its `ADD CONSTRAINT` / `CREATE INDEX` statements have
no `IF NOT EXISTS`, so it only ever runs against an empty database.

1. Actions → **Supabase migrations** → Run from `master`.
2. Run **`dry-run` first** with `environment = production`. It prints the pending
   migrations and executes no SQL. (On a virgin database the migration history
   table does not exist yet, so this first plan is advisory — the workflow marks
   that step non-blocking when the target has zero tables.)
3. Re-run with `environment = production`, `mode = apply`. That applies the
   baseline in one transaction, records it in
   `supabase_migrations.schema_migrations`, and runs a **verify** step (every
   local migration recorded, at least 59 public tables, `profiles` /
   `handle_new_user` absent).

**One-time, on dev/staging — already done 2026-08-22.** That project already has
this schema, so the baseline must be *registered*, never applied. Dispatch with
`environment = staging`, `mode = register-baseline` — it runs
`supabase migration repair --status applied 20260821000000` and executes no SQL.
The mode refuses to run against an empty database. After this, both projects
share one history and later pushes apply only what comes after the baseline.

**After bootstrap:**
- [ ] Populate production **Vault secrets** (email/SMTP, external API, webhooks,
      channel connections) — the baseline ships none.
- [ ] Point `DATABASE_URL`, `NEXT_PUBLIC_SUPABASE_URL`,
      `SUPABASE_SERVICE_ROLE_KEY` at the prod project.
- [ ] Configure project-level settings outside the DB: auth providers, redirect
      URLs, SMTP, JWT expiry.
- [ ] Confirm the `vector`, `citext`, `pgcrypto`, `uuid-ossp` and
      `supabase_vault` extensions are enabled.

### 4b. Incremental migration (existing production database)

1. `supabase migration new <name>` and write the change in the generated file.
   No `BEGIN`/`COMMIT` (the CLI wraps each migration and writes its history row
   in the same transaction) and no `CREATE INDEX CONCURRENTLY` (it cannot run
   inside one — ship the DDL through CI and build such an index by hand,
   off-peak). Keep it idempotent and note deploy ordering in the header.
2. Apply it to dev/staging first: Actions → **Supabase migrations** → run from
   your branch with `environment = staging`, `mode = apply`.
3. Merge to `master`. Any push touching `supabase/migrations/**` applies to
   **production** automatically, gated by the `production` GitHub environment —
   add a required reviewer there if you want a human approval step.
4. Re-run Drizzle type generation locally if the schema in `lib/` changed, and
   confirm `npx tsc --noEmit` still passes.
5. Sanity-check with `list_tables` / a targeted `select` that the change landed.

> Destructive changes (drops/renames): make sure every reader is already on code
> that no longer needs the old shape **before** the migration lands. See §2,
> item 2.
>
> The loose SQL in `drizzle/`, `migrations/` and `sql/` is historical — read it
> for provenance, do not add to it.

---

## 5. Secrets & environment variables

Secrets are **not** centralized — each surface reads its own copy. Register a new
value in every place that needs it **before** the code that reads it deploys.

| Surface | Where secrets live |
|---------|-------------------|
| Dashboard | The web host's env config (mirror `.env.example`) |
| Each Worker | `production` GitHub environment → pushed via `wrangler secret bulk` on deploy. Non-secret config lives in that Worker's `wrangler.jsonc` env block. |
| Cloud Run | `production` GitHub environment (Variables + Secrets); auth is keyless via WIF |
| Widget | `production` GitHub environment (R2 S3 creds + `R2_BUCKET_NAME`) |

Notes carried from the workflow headers:
- `SUPABASE_SERVICE_ROLE_KEY` (GitHub) maps to the Worker binding
  `SUPABASE_SERVICE_KEY`.
- `GEMINI_KEY` is pushed to both `GEMINI_KEY` and `GEMINI_API_KEY`.
- `CRON_SECRET` (billing / audit crons) **must match** the dashboard's
  `CRON_SECRET`.
- `rc-knowledge-index-trigger`'s `CLOUD_RUN_URL` is **not** managed by the
  workflow — after deploying Cloud Run, set it once by hand; later deploys
  preserve it:
  ```bash
  cd workers/rc-knowledge-index-trigger
  npx wrangler secret put CLOUD_RUN_URL
  ```
- `INGEST_EMAIL_SECRET` (airbnb worker) must match the dashboard's
  `INGEST_EMAIL_SECRET`.

---

## 6. Deploy the Next.js dashboard

The dashboard has **no in-repo deploy workflow** — it is built and served by an
external host (connected to the GitHub repo). To release it:

1. Merge the release to `master`.
2. Confirm the host builds `master` (production branch) and that any new env
   vars from `.env.example` are set in the host's production environment
   **before** the build that reads them.
3. Wait for the host's build to go green and promote/serve the new deployment.
4. Verify `NEXT_PUBLIC_APP_URL` and the Supabase/DB vars point at production.

> If the dashboard has instead been containerized/hosted elsewhere since this SOP
> was written, follow that host's promotion flow — the rule that it ships from
> `master` after the DB migration still holds.

---

## 7. Deploy Workers, Cloud Run & the widget

All of these deploy the same way: **merge to `master`** and the path-filtered
workflow runs automatically, or trigger it manually.

### Automatic (normal path)
Pushing to `master` runs each workflow whose `paths:` filter matches your diff:

| Changed path | Workflow that fires |
|--------------|--------------------|
| `workers/rc-widget-websocket/**` | Deploy widget websocket |
| `workers/rc-billing-cron/**` | Deploy billing cron |
| `workers/rc-audit-archive/**` | Deploy audit archive |
| `workers/rc-webhook-consumer/**` | Deploy webhook consumer |
| `workers/rc-knowledge-index-trigger/**` | Deploy knowledge worker |
| `workers/rc-airbnb-email-ingest/**` | Deploy airbnb email ingest |
| `cloud-run/knowledge-doc-handler/**` | Deploy knowledge doc handler |
| `widget/src/**`, `scripts/build-widget.mjs`, `scripts/deploy-widget.mjs` | Deploy widget script |

(Each list also includes its own workflow YAML, so editing the workflow
re-triggers it.)

### Manual (re-deploy without a code change)
Actions → pick the workflow → **Run workflow** → choose **`master`** and, where
the workflow offers an `environment` input, select **`production`**. Production
runs are refused from any ref other than `master`.

> **Staging:** the same workflows offer a `staging` environment via manual
> dispatch from *any* branch — deploy to staging first to smoke-test a risky
> Worker/Cloud Run change before merging to `master`. (`rc-webhook-consumer` and
> `rc-airbnb-email-ingest` are production-only — no staging env.)

### First-ever deploy of a surface
Some targets need one-time infra to exist before their first deploy — the queue
for `rc-webhook-consumer`, the staging queue/bucket-notification for the
knowledge worker, the Email Routing rule for the airbnb worker, the WIF binding
for Cloud Run. These are documented in each Worker's README; they are **not**
part of a routine release.

---

## 8. Post-deploy verification

- [ ] **Dashboard** loads, login works, an authenticated dashboard page renders.
- [ ] **DB** — the migrated tables/columns exist and the app reads them without
      error (watch server logs / Supabase logs; run `get_advisors` for new
      security/perf warnings).
- [ ] **Live chat** — open a widget session, confirm the WebSocket connects and
      a message round-trips; claim/release a conversation.
- [ ] **Crons** — check the next scheduled run (billing 03:00 UTC, audit 03:30
      UTC) or trigger a manual invocation; confirm `CRON_SECRET` matches.
- [ ] **Knowledge pipeline** — upload a `.pdf`/`.xlsx`, confirm it flows
      R2 → queue → Cloud Run → chunks appear + bell notification.
- [ ] **Widget CDN** — `script.js` and `frame.html` serve the new build.
- [ ] Each Actions run is green; skim logs for `::warning::` lines (e.g. an
      unset optional secret).

---

## 9. Rollback

- **Workers / Cloud Run / widget:** re-run the deploy workflow from the last-good
  `master` commit (revert the offending commit on `master`, which re-triggers the
  path-filtered deploy), or roll back in the Cloudflare/Cloud Run dashboard.
- **Dashboard:** promote the previous deployment in the web host.
- **Database:** there is **no automatic down-migration.** Forward-only. If a
  destructive change broke production, apply a corrective SQL fix-forward. This
  is why §2 insists destructive changes are sequenced and backward-compatible —
  a bad schema change is the hardest thing here to undo. The baseline Action's
  dry-run exists precisely so schema apply is proven before it commits.

---

## Quick reference — a routine release

```
1. Branch green: tsc + eslint pass, UI verified.
2. Merge PR → master.
3. DB: apply the release's incremental SQL (§4b) against prod (5432, one txn/file).
4. Register any new secrets in every consuming surface (§5).
5. Dashboard: host builds master → promote (§6).
6. Workers/Cloud Run/widget: master push auto-deploys by path; else dispatch (§7).
7. Verify §8. Rollback per §9 if needed.
```
