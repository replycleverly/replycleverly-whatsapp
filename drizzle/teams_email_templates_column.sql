-- Move the Customer Service email templates out of
-- teams.customer_service_config->'emailTemplates' into a dedicated
-- teams.email_templates jsonb column.
--
-- Mirrors the email_config split (drizzle/email_config_vault_migration.sql):
-- new column + backfill, app code reads the new column with a LEGACY FALLBACK
-- to the old blob key, and the strip runs LAST — only after that code is
-- deployed everywhere that talks to this database (dashboard + cron).
--
-- Idempotent and ORDER-SENSITIVE. Steps 0-2 are safe to run any time; step 3
-- is destructive for OLD code paths and must be run separately.
--
-- STATUS: fully applied (steps 0-3) to the dev/staging project
-- (eyimmgycowgjxqcsuftt) on 2026-07-27 — 2 teams migrated, 0 legacy keys left.
-- There is no production database yet; when one is stood up it starts empty, so
-- steps 0-2 are a no-op there and only the column (step 1) actually matters.

-- 0. Backup: one row per team that currently stores templates in the blob.
--    Kept as a table (not a file) so a restore is a single UPDATE ... FROM.
create table if not exists public.teams_email_templates_backup_20260727 (
  team_id uuid primary key,
  email_templates jsonb,
  backed_up_at timestamptz not null default now()
);

insert into public.teams_email_templates_backup_20260727 (team_id, email_templates)
select id, customer_service_config -> 'emailTemplates'
  from public.teams
 where customer_service_config ? 'emailTemplates'
on conflict (team_id) do nothing;

-- 1. Column.
alter table public.teams add column if not exists email_templates jsonb;

comment on column public.teams.email_templates is
  'Customer Service email templates: { ticketCreated, ticketResolved, couldNotReach, customTemplates[] } — see CustomerServiceConfig["emailTemplates"] in lib/ai-setup/types.ts. Migrated out of customer_service_config->emailTemplates.';

-- 2. Backfill from the legacy blob (only teams that have not been migrated).
update public.teams
   set email_templates = customer_service_config -> 'emailTemplates'
 where email_templates is null
   and customer_service_config ? 'emailTemplates';

-- 2b. Refresh stale backup rows. Step 0 inserts ON CONFLICT DO NOTHING, so a
--     team whose blob was edited AFTER the first run still carries the older
--     snapshot — which would make the rollback below restore the wrong content.
--     Re-run this immediately before step 3.
update public.teams_email_templates_backup_20260727 b
   set email_templates = t.customer_service_config -> 'emailTemplates',
       backed_up_at = now()
  from public.teams t
 where b.team_id = t.id
   and t.customer_service_config ? 'emailTemplates'
   and b.email_templates is distinct from (t.customer_service_config -> 'emailTemplates');

-- 3. Strip the legacy key. RUN LAST, AFTER the app code that reads
--    teams.email_templates is deployed. Until then leave it: the fallback in
--    mergeEmailTemplates() keeps both old and new code working, and removing
--    it early makes OLD code silently serve default templates.
--
--    The gate aborts the whole statement unless every team about to be
--    stripped is mirrored in BOTH the new column and a current backup row, so
--    a half-finished backfill can never silently lose templates.
--
-- do $$
-- declare
--   unsafe int;
-- begin
--   select count(*) into unsafe
--     from public.teams t
--    where t.customer_service_config ? 'emailTemplates'
--      and (
--        t.email_templates is distinct from (t.customer_service_config -> 'emailTemplates')
--        or not exists (
--          select 1 from public.teams_email_templates_backup_20260727 b
--           where b.team_id = t.id
--             and b.email_templates = (t.customer_service_config -> 'emailTemplates')
--        )
--      );
--   if unsafe > 0 then
--     raise exception 'Aborting strip: % team(s) not fully backfilled/backed up', unsafe;
--   end if;
-- end $$;
--
-- update public.teams
--    set customer_service_config = customer_service_config - 'emailTemplates'
--  where customer_service_config ? 'emailTemplates';

-- Rollback (restore the blob key from the backup table):
--
-- update public.teams t
--    set customer_service_config =
--          coalesce(t.customer_service_config, '{}'::jsonb)
--          || jsonb_build_object('emailTemplates', b.email_templates)
--   from public.teams_email_templates_backup_20260727 b
--  where b.team_id = t.id
--    and b.email_templates is not null;
