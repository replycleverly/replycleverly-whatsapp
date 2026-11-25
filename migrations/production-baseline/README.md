# Production baseline — provenance

> **Nothing here is applied, built, or run.** The baseline is a single ordinary
> migration file, `supabase/migrations/20260821000000_production_baseline.sql`,
> owned and edited like any other. This directory keeps the notes behind it.

## Why a squashed baseline exists

The dev/staging project's `supabase_migrations.schema_migrations` holds 110
entries but the **oldest is `20260701214152`** — the entire pre-July-2026 base
schema was never recorded as a migration, and the loose SQL in `drizzle/` (103
files), `migrations/` (12) and `sql/` (11) is unordered with no journal.

So there was no set of migrations that built the schema from zero. Replaying what
existed would have produced a partial, broken database. The baseline is instead a
`supabase db dump` of dev/staging (2026-07-31) plus the ten migrations that
landed after it, plus the platform reference data a fresh database needs to boot,
plus a cleanup step — squashed into one file. Its header documents every section,
what is deliberately excluded, and the commit each post-dump delta came from.

It was assembled from four source SQL files that lived in this directory, with
the dev-only `affiliate` schema and `affiliate_app` role filtered out. That
assembly is done: the result is committed, verified, and frozen, so the sources
and the build script that produced them were removed on 2026-08-22. If you ever
need the original dump back, it is in git history — find the commit that removed
it with `git log --diff-filter=D -- migrations/production-baseline/01_schema.sql`
and `git show <that-commit>^:migrations/production-baseline/01_schema.sql`. The
live dev/staging project can also just be re-dumped.

## Verified

The baseline was applied to a clean `supabase/postgres:17.6.1.075` container and
diffed against the source project:

| Object | Source | Rebuilt |
|---|---|---|
| public tables | 62 | 59 ✅ (2 backup tables + `profiles` intentionally dropped) |
| views / enums | 3 / 22 | 3 / 22 ✅ |
| functions | 15 | 14 ✅ (`handle_new_user` intentionally dropped) |
| triggers | 15 | 15 ✅ |
| RLS policies | 5 | 2 ✅ (3 were on `profiles`) |
| tenant rows (orgs / users / conversations) | — | 0 / 0 / 0 ✅ |

Signup was smoke-tested after the drop: inserting into `auth.users` succeeds with
no trigger and no error.

## Retired: `profiles` + the signup hook

`public.profiles` and its `on_auth_user_created` trigger are dropped in SECTION 4,
so production never carries them. The application reads `user_profile` in ~70
places and never read `profiles`.

Nothing is lost: in the source project's 35 rows, `phone`, `country` and
`business_name` were NULL on every row, and the 17 non-null `full_name` values
duplicate `auth.users.raw_user_meta_data`, which is untouched. No foreign keys,
views or functions referenced the table; its only dependents were 3 self-scoped
RLS policies. Account provisioning is unaffected — `user_profile` and
`organizations` rows are created by `lib/onboarding/provision.ts`, not by the
trigger.

To apply the same removal to the existing dev/staging project, run
`drizzle/drop_profiles_and_signup_trigger.sql` (idempotent, verified).

## Gap `supabase db dump` left

`on_auth_user_created` lives on `auth.users`, a managed schema the dump skips.
Deliberately **not** restored — it and the `profiles` table it fed are retired
(above). The other gap, the cluster-level `affiliate_app` role, no longer applies:
production has no `affiliate` schema and no such role.

## The affiliate schema

Dev/staging keeps 11 Prisma-owned tables in a separate `affiliate` schema.
Production gets none of it. Exactly one is carried over —
`affiliate."User"` → `public.affiliate_users`, created by
`supabase/migrations/20260822000000_affiliate_users.sql`. The other ten go back
only when the feature needs them; `AFFILIATE_SCHEMA.md` has their shapes.
Affiliate attribution already has a home on the public side:
`coupons.affiliate_id` plus `coupon_redemptions`, which records `org_id` and
`revenue_generated`.

## Where the process lives now

`supabase/README.md` — adding a migration, the workflow, the per-environment
secret, and the one-time bootstrap.
