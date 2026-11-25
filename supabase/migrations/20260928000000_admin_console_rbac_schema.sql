-- Admin-console RBAC schema: bring production up to dev/staging.
--
-- WHY
-- The separate admin application (replycleverly/rc-admin-panel) gates every
-- page on admin_roles / admin_permission_slugs / admin_role_permission_slugs
-- and on admin_users.is_admin / role_id. Those were applied to dev/staging by
-- hand and left out of 20260821000000_production_baseline.sql (see its
-- SECTION 1 note), so production never got them. A diff of the public schema
-- of both databases shows these are the ONLY differences besides
-- idx_teams_org_active:
--
--   * admin_roles, admin_permission_slugs, admin_role_permission_slugs
--   * admin_users.is_admin, admin_users.role_id
--   * admin_users_auth_id_fkey, admin_users_role_id_fkey
--   * idx_admin_users_auth_id, idx_admin_users_role_id,
--     uq_admin_users_auth_id, uq_admin_users_email_live
--     (replacing the case-sensitive admin_users_email_key)
--   * idx_teams_org_active on teams
--
-- On dev/staging every object already exists, so the DDL is a no-op there.
--
-- NO admin_users BACKFILL
-- No existing admin_users row is updated. New columns take their defaults
-- (is_admin = false, role_id = null). The admin app signs in on auth_id, and
-- lets is_super_admin through every permission check before it looks at a
-- role, so existing super admins keep full access; everyone else is given a
-- role from the admin app.
--
-- Without a backfill the new constraints must hold for the rows exactly as they
-- are. The preflight block checks that first and raises with the offending rows
-- named, so a bad row fails the run before anything changes (the CLI rolls the
-- whole file back).
--
-- NOT CARRIED OVER
--   * The six legacy admin_users columns dev/staging dropped (invited_by,
--     invited_at, accepted_at, last_login_at, can_access_main,
--     can_access_affiliate) stay on production. Dropping them deletes data,
--     and nothing reads or requires them: all are nullable or defaulted.
--   * teams_*_backup_20260727 (one-off dev backups) and the hypopg /
--     index_advisor extensions (Supabase dashboard tooling).
--
-- SEED DATA
-- The six predefined roles, the 19 permission slugs and their grants, as in
-- rc-admin-panel's sql/admin-rbac.sql. Slugs use ON CONFLICT DO NOTHING so a
-- label edited from the admin app is never overwritten; the six seeded roles'
-- grants are rebuilt, roles created in the admin app are left alone. On
-- dev/staging this adds the permission slugs 12-19 it is still missing.
--
-- KEYS
-- The three tables keep gen_random_uuid() rather than uuid_generate_v7():
-- they already exist on dev/staging with that default, and matching it keeps
-- the environments identical.
--
-- DEPLOY ORDERING
-- Land this BEFORE deploying an admin-app build against production — it reads
-- every object created here. This dashboard reads only admin_users.auth_id,
-- which is untouched. Run it on staging first (manual dispatch).

-- Fail fast rather than queue behind a long query while holding locks on
-- admin_users and teams.
set local lock_timeout = '10s';

-- ---------------------------------------------------------------------------
-- 0. Preflight — read-only. Raises before any change is made.
-- ---------------------------------------------------------------------------
do $$
declare
  bad text;
begin
  -- admin_users_auth_id_fkey: every auth_id must be a real auth account.
  select string_agg(a.email, ', ') into bad
    from public.admin_users a
   where a.auth_id is not null
     and not exists (select 1 from auth.users u where u.id = a.auth_id);
  if bad is not null then
    raise exception 'preflight: admin_users.auth_id points at a deleted auth account for: %. Null or correct it, then re-run.', bad;
  end if;

  -- uq_admin_users_auth_id: one row per auth account.
  select string_agg(auth_id::text, ', ') into bad
    from (select auth_id from public.admin_users where auth_id is not null
           group by auth_id having count(*) > 1) d;
  if bad is not null then
    raise exception 'preflight: more than one admin_users row has auth_id %. Keep one row per person, then re-run.', bad;
  end if;

  -- uq_admin_users_email_live: case-insensitive among rows with an auth_id.
  -- The constraint it replaces (admin_users_email_key) was case-sensitive.
  select string_agg(e, ', ') into bad
    from (select lower(email) e from public.admin_users where auth_id is not null
           group by 1 having count(*) > 1) d;
  if bad is not null then
    raise exception 'preflight: admin_users has signed-up emails that differ only in case: %. Merge or delete the duplicates, then re-run.', bad;
  end if;

  -- Not an error: the admin app signs in on auth_id, so these rows cannot
  -- sign in, and with no backfill they stay that way.
  select string_agg(email, ', ') into bad from public.admin_users where auth_id is null;
  if bad is not null then
    raise notice 'preflight: admin_users with no auth_id (cannot sign in to the admin app): %', bad;
  end if;
end $$;

create extension if not exists "pgcrypto";

-- ---------------------------------------------------------------------------
-- 1. RBAC tables
-- ---------------------------------------------------------------------------
create table if not exists public.admin_roles (
  id           uuid primary key default gen_random_uuid(),
  -- Machine key used in code (e.g. "finance"). Stable; do not rename.
  name         text        not null unique,
  label        text        not null,
  description  text        not null default '',
  is_active    boolean     not null default true,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);

-- role_index is what the admin app checks and is IMMUTABLE once a row exists;
-- slug and description are editable labels.
create table if not exists public.admin_permission_slugs (
  id           uuid primary key default gen_random_uuid(),
  slug         text        not null unique,
  role_index   integer     not null unique constraint admin_permission_slugs_role_index_positive check (role_index > 0),
  description  text        not null,
  is_active    boolean     not null default true,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);

create table if not exists public.admin_role_permission_slugs (
  role_id             uuid        not null references public.admin_roles(id) on delete cascade,
  permission_slug_id  uuid        not null references public.admin_permission_slugs(id) on delete cascade,
  created_at          timestamptz not null default now(),
  primary key (role_id, permission_slug_id)
);

create index if not exists idx_admin_role_permission_slugs_role
  on public.admin_role_permission_slugs (role_id);
create index if not exists idx_admin_role_permission_slugs_slug
  on public.admin_role_permission_slugs (permission_slug_id);

-- As on dev/staging: RLS on, no policies. Only the postgres / service-role
-- connection the admin app uses can read them.
alter table public.admin_roles                 enable row level security;
alter table public.admin_permission_slugs      enable row level security;
alter table public.admin_role_permission_slugs enable row level security;

-- ---------------------------------------------------------------------------
-- 2. admin_users — columns, constraints, indexes (no row updates)
-- ---------------------------------------------------------------------------
alter table public.admin_users
  add column if not exists is_admin boolean not null default false;
alter table public.admin_users
  add column if not exists role_id uuid;

do $$
begin
  alter table public.admin_users
    add constraint admin_users_role_id_fkey
    foreign key (role_id) references public.admin_roles(id) on delete set null;
exception when duplicate_object then null;
end $$;

-- Nullable, ON DELETE SET NULL: deleting someone from Supabase auth is never
-- blocked; their allowlist row survives with auth_id = null.
do $$
begin
  alter table public.admin_users
    add constraint admin_users_auth_id_fkey
    foreign key (auth_id) references auth.users(id) on delete set null;
exception when duplicate_object then null;
end $$;

create index if not exists idx_admin_users_role_id on public.admin_users (role_id);
create index if not exists idx_admin_users_auth_id on public.admin_users (auth_id);

-- One live row per auth account; email unique only among live rows, and
-- case-insensitively, so a removed admin can be re-invited.
create unique index if not exists uq_admin_users_auth_id
  on public.admin_users (auth_id) where auth_id is not null;

alter table public.admin_users drop constraint if exists admin_users_email_key;
create unique index if not exists uq_admin_users_email_live
  on public.admin_users (lower(email)) where auth_id is not null;

-- ---------------------------------------------------------------------------
-- 3. Seed the RBAC tables
-- ---------------------------------------------------------------------------
insert into public.admin_permission_slugs (slug, role_index, description) values
  ('revenue.view',       1,  'View the revenue dashboard, MRR/ARR and sales trends'),
  ('analytics.view',     2,  'View website analytics, GA4 traffic and Clarity insights'),
  ('customers.view',     3,  'View the customer list and their plans'),
  ('customers.manage',   4,  'Enable, disable, reset or delete customer accounts'),
  ('payments.view',      5,  'View subscription and add-on payment history'),
  ('coupons.view',       6,  'View coupon codes and their redemptions'),
  ('coupons.manage',     7,  'Create, activate, deactivate and delete coupon codes'),
  ('marketing.view',     8,  'View announcements (banners and flash screens)'),
  ('marketing.manage',   9,  'Publish, schedule and delete announcements'),
  ('teams.view',         10, 'View the admin team and their roles'),
  ('teams.manage',       11, 'Invite admins, change roles and revoke admin access'),
  ('knowledge.manage',   12, 'Suspend and restore knowledge base items that breach policy'),
  ('settings.manage',    13, 'Change platform-level app_config settings'),
  ('plans.view',         14, 'View pricing plans, their subscribers and their limits'),
  ('plans.manage',       15, 'Create plans, change their pricing and their permission limits'),
  ('permissions.view',   16, 'View the permission registry'),
  ('permissions.manage', 17, 'Add permissions and rename their slugs and descriptions'),
  ('roles.view',         18, 'View the roles and the permissions each one grants'),
  ('roles.manage',       19, 'Create roles, change what they grant, retire and delete them')
on conflict (role_index) do nothing;

insert into public.admin_roles (name, label, description) values
  ('super_admin', 'Super admin', 'Unrestricted access, including managing other admins'),
  ('admin',       'Admin',       'Full access to every section except admin team management'),
  ('finance',     'Finance',     'Revenue, payments and coupon codes'),
  ('marketing',   'Marketing',   'Analytics and announcements'),
  ('support',     'Support',     'Customer accounts and analytics'),
  ('viewer',      'Viewer',      'Read-only access to every section')
on conflict (name) do update
  set label       = excluded.label,
      description = excluded.description,
      updated_at  = now();

-- Grants are keyed on role_index, not slug: slugs are renameable from the
-- admin app. Only the six seeded roles are rebuilt.
delete from public.admin_role_permission_slugs j
using public.admin_roles r
where j.role_id = r.id
  and r.name in ('super_admin', 'admin', 'finance', 'marketing', 'support', 'viewer');

insert into public.admin_role_permission_slugs (role_id, permission_slug_id)
select r.id, p.id
from (values
    -- super_admin: everything
    ('super_admin', 1),  ('super_admin', 2),  ('super_admin', 3),
    ('super_admin', 4),  ('super_admin', 5),  ('super_admin', 6),
    ('super_admin', 7),  ('super_admin', 8),  ('super_admin', 9),
    ('super_admin', 10), ('super_admin', 11), ('super_admin', 12),
    ('super_admin', 13), ('super_admin', 14), ('super_admin', 15),
    ('super_admin', 16), ('super_admin', 17), ('super_admin', 18),
    ('super_admin', 19),
    -- admin: everything except teams.manage (11), permissions.manage (17)
    -- and roles.manage (19)
    ('admin', 1),  ('admin', 2),  ('admin', 3),  ('admin', 4),
    ('admin', 5),  ('admin', 6),  ('admin', 7),  ('admin', 8),
    ('admin', 9),  ('admin', 10), ('admin', 12), ('admin', 13),
    ('admin', 14), ('admin', 15), ('admin', 16), ('admin', 18),
    ('finance', 1), ('finance', 5), ('finance', 6), ('finance', 7),
    ('finance', 14),
    ('marketing', 2), ('marketing', 8), ('marketing', 9), ('marketing', 6),
    ('support', 3), ('support', 4), ('support', 2), ('support', 12),
    ('viewer', 1),  ('viewer', 2),  ('viewer', 3),  ('viewer', 5),
    ('viewer', 6),  ('viewer', 8),  ('viewer', 10), ('viewer', 14),
    ('viewer', 16), ('viewer', 18)
  ) as g(role_name, permission_index)
join public.admin_roles r            on r.name = g.role_name
join public.admin_permission_slugs p on p.role_index = g.permission_index
on conflict (role_id, permission_slug_id) do nothing;

-- ---------------------------------------------------------------------------
-- 4. teams — index present on dev/staging, missing on production
--
-- Serves the "active teams of an org" lookup. teams is small, so a plain
-- (non-concurrent) build inside the migration transaction is a brief write
-- lock.
-- ---------------------------------------------------------------------------
create index if not exists idx_teams_org_active
  on public.teams (org_id, name)
  where is_active and status = 'ACTIVE'::public.status_values_enum and is_deleted = false;

-- ---------------------------------------------------------------------------
-- 5. Verify — raises (rolling the whole file back) if anything is missing
-- ---------------------------------------------------------------------------
do $$
declare
  missing text;
begin
  select string_agg(x, ', ') into missing from (
    select 'table ' || t as x from unnest(array['admin_roles','admin_permission_slugs','admin_role_permission_slugs']) t
     where to_regclass('public.' || t) is null
    union all
    select 'column admin_users.' || c from unnest(array['is_admin','role_id']) c
     where not exists (select 1 from information_schema.columns
                        where table_schema = 'public' and table_name = 'admin_users' and column_name = c)
    union all
    select 'index ' || i from unnest(array['idx_admin_users_auth_id','idx_admin_users_role_id','uq_admin_users_auth_id',
                                           'uq_admin_users_email_live','idx_teams_org_active']) i
     where to_regclass('public.' || i) is null
    union all
    select 'constraint ' || k from unnest(array['admin_users_auth_id_fkey','admin_users_role_id_fkey']) k
     where not exists (select 1 from pg_constraint where conname = k)
    union all
    select 'permission slugs (have ' || count(*) || ' of 19)' from public.admin_permission_slugs
     where role_index between 1 and 19 having count(*) <> 19
  ) m;

  if missing is not null then
    raise exception 'verify: still missing after migration: %', missing;
  end if;
end $$;
