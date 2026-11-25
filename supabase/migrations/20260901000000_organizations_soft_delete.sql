-- Organization soft-delete: is_deleted / deleted_at / comment_on_deleted.
--
-- Account deletion had a hole in the middle of it. `deleteMyAccountAction`
-- already wrote `organizations.is_deleted` — a column that never existed — so
-- the UPDATE was silently discarded by PostgREST and the org, its teams, its
-- members and its recurring SkipCash charges all survived the owner deleting
-- their account. This adds the column the whole flow assumes.
--
-- Semantics:
--   is_deleted          the org-wide kill flag. TRUE ⇒ nobody in the org can
--                       reach the dashboard, the public API refuses its keys,
--                       and no checkout/renewal may run for it. Mirrors
--                       teams.is_deleted one level up.
--   deleted_at          when it happened (NULL while is_deleted = false).
--   comment_on_deleted  why it happened, in prose — "Owner … deleted their
--                       account" for the self-service path, and whatever
--                       reason an automated/support-driven deletion carries.
--                       Free text on purpose: this row outlives the auth user
--                       and is the only record of the cause left behind.
--
-- Deletion is deliberately SOFT: invoices, conversations and audit rows keep
-- their org_id FK, so a hard DELETE would cascade away the billing history we
-- are required to retain.
--
-- DEPLOY ORDERING: this lands BEFORE the dashboard/worker build that reads
-- the column — the new code selects it on the auth path, and selecting a
-- missing column is a 42703 on every request. Old builds are unaffected: they
-- never read it, and the default keeps every existing org active.
--
-- Idempotent via IF NOT EXISTS.

alter table public.organizations
  add column if not exists is_deleted boolean not null default false,
  add column if not exists deleted_at timestamptz,
  add column if not exists comment_on_deleted text;

comment on column public.organizations.is_deleted is
  'Org-wide soft-delete kill flag. TRUE blocks dashboard access, API keys and all billing for every member of the org.';
comment on column public.organizations.deleted_at is
  'When the organization was soft-deleted; NULL while is_deleted = false.';
comment on column public.organizations.comment_on_deleted is
  'Free-text reason recorded at deletion time (self-service, automated cleanup, support action).';

-- Every hot path (auth, API keys, billing) filters on `is_deleted = false`,
-- which the planner reads as "almost the whole table" — so index the rare
-- side instead: deleted orgs stay cheap to look up for support/reporting
-- without carrying an index entry for every active row.
create index if not exists idx_organizations_deleted
  on public.organizations (deleted_at desc)
  where is_deleted = true;
