# Database migrations

Every schema change lives in `supabase/migrations/` and reaches a database only
through the **Supabase migrations** GitHub Action
(`.github/workflows/supabase-migrations.yml`), which runs `supabase db push`.
Nothing is applied by hand in the SQL editor or through the MCP server any more —
a change applied by hand is a change the next environment will not get.

## Adding a migration

```bash
supabase migration new add_widget_theme      # creates supabase/migrations/<ts>_add_widget_theme.sql
$EDITOR supabase/migrations/*_add_widget_theme.sql
```

Rules that matter here:

- **No `BEGIN`/`COMMIT` in the file.** The CLI wraps each migration in a
  transaction and writes its `schema_migrations` row inside that transaction, so
  the migration and its history entry commit or roll back together.
- **Write it idempotently** (`IF NOT EXISTS`, `DROP … IF EXISTS`, guarded
  `DO $$` blocks for constraints) so a re-run after a partial failure is safe.
- **`CREATE INDEX CONCURRENTLY` cannot be used** — it cannot run inside a
  transaction. On a large table, ship the column/table migration through CI and
  build the index by hand, off-peak, as a separate step.
- **Order matters against deploys.** A migration that drops a column the running
  worker still selects must land *after* that worker is deployed; one that adds a
  column the new code needs must land *before*. Say which in the file header.

Then: PR → merge to `master` → the workflow applies it to production
automatically. Apply it to dev/staging first with a manual dispatch
(`environment: staging`, `mode: apply`) from your branch.

## How the workflow decides what to do

| Trigger | Environment | Mode |
|---|---|---|
| push to `master` touching `supabase/migrations/**` | `production` | `apply` |
| manual dispatch | whatever you pick | `dry-run` (default), `apply`, or `register-baseline` |

`dry-run` prints the migrations that *would* run (`supabase db push --dry-run`).
It executes no SQL, so it proves what is pending — not that the SQL is correct.

Each environment needs one secret, `DATABASE_URL`: a **session mode (port
5432)** connection string with the password **percent-encoded**. The 6543
transaction pooler cannot run DDL, and the workflow rejects it. Production falls
back to the existing `PRODUCTION_DATABASE_URL` secret if `DATABASE_URL` is
unset.

It shares a name with the application's `DATABASE_URL` but not a value: the app
connects over the 6543 pooler, this must be 5432. They live in different places
(GitHub Environment secrets vs. the Vercel/worker environment), so copying one
into the other is the only way to confuse them — and the preflight catches it.

## The baseline migration

`20260821000000_production_baseline.sql` builds the entire schema from zero. It
is an ordinary migration file — nothing generates it, and there is no build step.
It is also finished: leave it alone and add new migrations next to it.

It exists because the migration history could not be replayed: the dev/staging
project's `supabase_migrations.schema_migrations` only goes back to
`20260701214152`, the whole pre-July-2026 base schema was never recorded, and two
August changes (`knowledge_embedding_1024_bge_m3`, `message_rating`) were applied
without a record either. So the baseline is a squashed dump of dev/staging plus
the ten post-dump migrations. Provenance for every section is in its header; the
longer story is in `migrations/production-baseline/README.md`, which is notes
only — nothing there is built or run.

It carries no `affiliate` schema and no `affiliate_app` role. Dev/staging keeps 11
Prisma-owned tables in that separate schema; production keeps everything in
`public` and carries exactly one of them over:

| was | is now |
|---|---|
| `affiliate."User"` | `public.affiliate_users` |

The other ten — `Affiliate`, `AffiliateApplication`, `PromoCode`, `CampaignCode`,
`Referral`, `Commission`, `Payout`, `PayoutItem`, `UpgradeHistory`, `Session` —
are left out until the feature needs them; `AFFILIATE_SCHEMA.md` documents their
original shapes. Affiliate attribution already has a home on the public side:
`coupons.affiliate_id` plus `coupon_redemptions`, which records `org_id` and
`revenue_generated`.

`public.affiliate_users` is not created by the baseline: it is a NEW table that
dev/staging never had, so it arrives as an ordinary migration,
`20260822000000_affiliate_users.sql`, which runs on every environment on top of
the baseline. It follows this database's conventions rather than Prisma's:
snake_case columns, a `uuid` key defaulting to `public.uuid_generate_v7()`
(Postgres 17 has no native `uuidv7()`, and `pg_uuidv7` is not available on the
project, so that migration defines the function — use it for new tables),
`timestamptz`, and `extensions.citext` for the email.

One link is intentionally left for a later migration: `affiliate_users` →
`user_profile`, once affiliates are users with their own profile type — at which
point `password` gives way to Supabase auth. Details are in the source file's
closing note.

It is one-shot: SECTION 1 is a verbatim `supabase db dump`, whose `ADD CONSTRAINT`
and `CREATE INDEX` statements have no `IF NOT EXISTS`, so it only ever runs
against an empty database.

## One-time bootstrap

**Production (empty):** dispatch the workflow with `environment: production`,
`mode: apply`. It builds the schema and seeds the platform reference data. Then
work through the post-apply checklist in `docs/PRODUCTION_DEPLOYMENT_SOP.md`
(Vault secrets, auth settings, env vars).

**Dev/staging (already has the schema):** do **not** apply the baseline there —
it is one-shot for an empty database and would fail partway on the dump's
unguarded `ADD CONSTRAINT` / `CREATE INDEX` statements. Dispatch with
`environment: staging`, `mode: register-baseline`, which records
`20260821000000` as applied without running a line of SQL; everything after it
then applies normally. The workflow refuses this mode against an empty database.

> **Already done, 2026-08-22.** The dev/staging project has the baseline
> registered and `20260822000000_affiliate_users` applied (123 recorded
> migrations). Its `affiliate` schema is untouched — production simply never gets
> one.

After both, the two projects share one history and `supabase migration list`
lines up against either.
