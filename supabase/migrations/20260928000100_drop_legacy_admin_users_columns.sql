-- Drop the six legacy admin_users columns, so production matches dev/staging.
--
-- WHY
-- 20260928000000_admin_console_rbac_schema.sql brought production's admin
-- schema up to dev/staging but kept these columns, because dropping a column
-- deletes its data. Production's admin_users is empty, and dev/staging dropped
-- them long ago, so this finishes the job: afterwards admin_users is identical
-- in every environment.
--
--   invited_by, invited_at, accepted_at, last_login_at  — never written by the
--     admin app; invites are an auth account plus a row (addAdminAction).
--   can_access_main, can_access_affiliate — replaced by role_id / is_admin /
--     is_super_admin.
--
-- NOTHING READS THEM
-- Neither app references these columns on admin_users. (user_profile has its
-- own invited_by / invited_at / accepted_at; those are unrelated and stay.)
--
-- SAFETY
-- The guard below refuses to drop a column that holds data other than its
-- default, so a row added since production was checked is never silently lost.
-- On dev/staging the columns are already gone and every statement is a no-op.
--
-- DEPLOY ORDERING
-- None: no code reads these columns.

set local lock_timeout = '10s';

do $$
declare
  holding text;
begin
  select string_agg(c, ', ') into holding
    from (
      select 'invited_by' as c
       where exists (select 1 from information_schema.columns
                      where table_schema = 'public' and table_name = 'admin_users' and column_name = 'invited_by')
         and exists (select 1 from public.admin_users where (to_jsonb(admin_users) ->> 'invited_by') is not null)
      union all
      select 'invited_at'
       where exists (select 1 from information_schema.columns
                      where table_schema = 'public' and table_name = 'admin_users' and column_name = 'invited_at')
         and exists (select 1 from public.admin_users where (to_jsonb(admin_users) ->> 'invited_at') is not null)
      union all
      select 'accepted_at'
       where exists (select 1 from information_schema.columns
                      where table_schema = 'public' and table_name = 'admin_users' and column_name = 'accepted_at')
         and exists (select 1 from public.admin_users where (to_jsonb(admin_users) ->> 'accepted_at') is not null)
      union all
      select 'last_login_at'
       where exists (select 1 from information_schema.columns
                      where table_schema = 'public' and table_name = 'admin_users' and column_name = 'last_login_at')
         and exists (select 1 from public.admin_users where (to_jsonb(admin_users) ->> 'last_login_at') is not null)
      union all
      select 'can_access_main'
       where exists (select 1 from information_schema.columns
                      where table_schema = 'public' and table_name = 'admin_users' and column_name = 'can_access_main')
         and exists (select 1 from public.admin_users where (to_jsonb(admin_users) ->> 'can_access_main') is distinct from 'true')
      union all
      select 'can_access_affiliate'
       where exists (select 1 from information_schema.columns
                      where table_schema = 'public' and table_name = 'admin_users' and column_name = 'can_access_affiliate')
         and exists (select 1 from public.admin_users where (to_jsonb(admin_users) ->> 'can_access_affiliate') is distinct from 'false')
    ) c;

  if holding is not null then
    raise exception 'refusing to drop admin_users column(s) that hold non-default data: %. Review those rows first.', holding;
  end if;
end $$;

alter table public.admin_users drop column if exists invited_by;
alter table public.admin_users drop column if exists invited_at;
alter table public.admin_users drop column if exists accepted_at;
alter table public.admin_users drop column if exists last_login_at;
alter table public.admin_users drop column if exists can_access_main;
alter table public.admin_users drop column if exists can_access_affiliate;
