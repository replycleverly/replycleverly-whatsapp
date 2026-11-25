-- app_config — one table for platform-wide (app level) configuration.
--
-- WHY
-- Every knob this product has is scoped to somebody: teams.* is per business,
-- organizations.* per tenant, plan_permissions_assignment per plan. Settings
-- that belong to the APP ITSELF — the ones that are the same for every tenant
-- and that an operator needs to change without a deploy — have had nowhere to
-- live, so they end up as env vars (a redeploy to change, and a different value
-- per environment by accident) or as constants in code (a release to change).
-- This is the row-per-setting home for them: the platform admin panel edits a
-- row, every reader sees it immediately.
--
-- KEY IS THE PRIMARY KEY — deliberately, not a surrogate uuid. A config setting
-- is addressed by its name and there is exactly one of each; a uuid PK would let
-- two rows claim 'kb.max_upload_mb' and leave the winner to whichever query ran
-- last. This is the one table in the schema where the natural key is the whole
-- identity, so the lookup (`where key = $1`) is the primary key lookup, with no
-- second unique index to keep in step.
--
-- VALUE IS jsonb so a new setting is a row, never a migration: a boolean, a
-- number, a string and a nested object all fit the same column. Readers cast at
-- the edge (`value::boolean`, `value->>'x'`) and must treat a missing row as
-- "use the code default" — that is what keeps adding a key safe and what makes
-- deleting one a rollback rather than an outage.
--
-- NOT FOR SECRETS. API keys and tokens go where they already go — Supabase Vault
-- for per-business credentials, GitHub environment secrets pushed through
-- `wrangler secret bulk` for the workers (CLAUDE.md, "Worker deploys"). This
-- table is readable by anything holding a database connection and its rows are
-- meant to be shown in an admin UI; a credential in here is a credential
-- published.
--
-- SCOPE NOTE: app level means app level. A setting that varies per business
-- belongs on `teams` (as is_kb_upload_enabled does) and a per-tenant one on
-- `organizations` — resist the pull to make this a generic key/value bag with a
-- team_id column, which is how a config table stops being readable at a glance.
--
-- DEPLOY ORDERING: this lands BEFORE any build that reads or writes a key — the
-- table must exist first. Safe on its own: it starts empty, and an empty table
-- is exactly the "no row → code default" case every reader must already handle.

create table if not exists public.app_config (
  -- Dotted lowercase namespace, e.g. 'knowledge.max_upload_mb'. The CHECK keeps
  -- keys mechanically comparable — no trailing spaces, no case-variant twins
  -- ('Kb.Enabled' vs 'kb.enabled') that a PK on raw text would happily accept as
  -- two different settings.
  key text primary key
    constraint app_config_key_format
      check (key ~ '^[a-z0-9]+([._-][a-z0-9]+)*$'),

  -- Any JSON shape: true, 30, "daily", {"a":1}. NOT NULL — an absent setting is
  -- an absent ROW (reader falls back to the code default); a row holding NULL
  -- would be a third state nobody has a rule for. JSON null is still writable
  -- as 'null'::jsonb when a key genuinely needs to mean "explicitly nothing".
  value jsonb not null,

  -- What this key controls and what happens when it changes, in the operator's
  -- words. Shown beside the field in the admin panel: a config table whose keys
  -- are only decipherable by grepping the codebase gets edited by guesswork.
  description text,

  created_at timestamptz not null default now(),
  updated_at timestamptz,
  -- The admin-app account that last changed it (admin_users — NOT tenant
  -- user_profile; app-level config is never a tenant's to edit). The admin
  -- console is a SEPARATE application sharing this database, so the constraint
  -- lives here even though the dashboard never writes the column. SET NULL so
  -- removing an admin never blocks reading the config.
  updated_by uuid references public.admin_users (id) on delete set null
);

comment on table public.app_config is
  'Platform-wide configuration, one row per setting, addressed by `key` (the primary key). For values that are identical for every tenant and must be changeable without a deploy. Per-business settings belong on teams, per-tenant on organizations. Never store secrets here — those live in Supabase Vault or the workers'' deploy-pushed secrets.';
comment on column public.app_config.key is
  'Dotted lowercase identifier, e.g. ''knowledge.max_upload_mb''. The primary key: one row per setting, no duplicates possible.';
comment on column public.app_config.value is
  'The setting, as jsonb (boolean, number, string or object). A MISSING ROW means "use the code default" — every reader must handle that, which is what makes adding and removing keys safe.';
comment on column public.app_config.description is
  'Operator-facing explanation of what the key controls; rendered beside the field in the platform admin panel.';
comment on column public.app_config.updated_by is
  'admin_users.id of the admin-app account that last wrote the row. NULL when set by a migration/seed or when that admin has since been removed. The customer dashboard only reads this table; the separate admin app is what writes it.';

-- Keeps updated_at honest without every writer remembering to set it. Same
-- shared function the baseline attaches to agent_groups, conversation_memory, …
create or replace trigger app_config_set_updated_at
  before update on public.app_config
  for each row execute function public.set_updated_at();

-- Match the 62 baseline tables: RLS on, no policies. Default privileges in this
-- schema GRANT ALL on new tables to anon/authenticated, so without this the
-- table would be readable — and writable — through PostgREST with the
-- publishable key. The dashboard (direct Postgres) and the workers (service key)
-- both bypass RLS.
alter table public.app_config enable row level security;
