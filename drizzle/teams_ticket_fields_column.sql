-- Move the ticket field configuration out of
-- teams.customer_service_config->'ticketFields' into a dedicated
-- teams.ticket_fields jsonb column, and reshape it.
--
-- OLD shape (customer_service_config.ticketFields):
--   { standard: { name:     { enabled, required },
--                 email:    { enabled, required },
--                 phone:    { enabled, required },
--                 complaint:{ enabled, required } },
--     custom:   [ { key, label, aiPrompt, required } ] }
--
-- NEW shape (teams.ticket_fields):
--   { standard:   [ { key, label, type, required } ],   -- fixed 4, all required
--     additional: [ { key, label, type, required } ] }  -- business-defined
--
-- Two changes beyond the column move:
--   * standard fields become a canonical LIST — always collected, always
--     required, with a data type (name/complaint = text, email = email,
--     phone = phone). The old per-field enabled/required toggles are dropped;
--     they were never editable in the UI and never read at runtime.
--   * `custom` is renamed `additional` and loses `aiPrompt` — these describe
--     the ticket's shape, not a conversation script. Label, type and required
--     are what survive; every migrated field gets type 'text'.
--
-- Mirrors drizzle/teams_email_templates_column.sql: new column + backfill, app
-- code reads the new column with a LEGACY FALLBACK to the old blob key, and the
-- strip runs LAST.
--
-- Idempotent and ORDER-SENSITIVE. Steps 0-2 are safe to run any time; step 3
-- is destructive for OLD code paths and must be run separately.
--
-- STATUS: fully applied (steps 0-3) to the dev/staging project
-- (eyimmgycowgjxqcsuftt) on 2026-07-27. There is no production database yet.

-- 0. Backup: one row per team that currently stores ticket fields in the blob.
create table if not exists public.teams_ticket_fields_backup_20260727 (
  team_id uuid primary key,
  ticket_fields jsonb,
  backed_up_at timestamptz not null default now()
);

insert into public.teams_ticket_fields_backup_20260727 (team_id, ticket_fields)
select id, customer_service_config -> 'ticketFields'
  from public.teams
 where customer_service_config ? 'ticketFields'
on conflict (team_id) do nothing;

-- 1. Column.
alter table public.teams add column if not exists ticket_fields jsonb;

comment on column public.teams.ticket_fields is
  'What every ticket collects: { standard[], additional[] }, each field { key, label, type, required }. Standard is the canonical always-collected/always-required four (name, email, phone, complaint) and is re-derived on read; additional is business-defined. See TicketFieldsConfig in lib/ai-setup/types.ts. Migrated out of customer_service_config->ticketFields.';

-- 2. Backfill. Standard is written from the canonical list rather than from the
--    old toggles (those were never editable and never read). Additional keeps
--    each field's key/label/required and drops aiPrompt, defaulting type to
--    'text' — the old shape had no type to carry over.
update public.teams t
   set ticket_fields = jsonb_build_object(
         'standard', jsonb_build_array(
           jsonb_build_object('key','name',     'label','Name',     'type','text',  'required',true),
           jsonb_build_object('key','email',    'label','Email',    'type','email', 'required',true),
           jsonb_build_object('key','phone',    'label','Phone',    'type','phone', 'required',true),
           jsonb_build_object('key','complaint','label','Complaint','type','text',  'required',true)
         ),
         'additional', coalesce(
           (
             select jsonb_agg(
                      jsonb_build_object(
                        'key',      coalesce(nullif(field ->> 'key', ''), gen_random_uuid()::text),
                        'label',    coalesce(field ->> 'label', ''),
                        'type',     'text',
                        'required', coalesce((field ->> 'required')::boolean, false)
                      )
                      order by ordinality
                    )
               from jsonb_array_elements(
                      case
                        when jsonb_typeof(t.customer_service_config -> 'ticketFields' -> 'custom') = 'array'
                          then t.customer_service_config -> 'ticketFields' -> 'custom'
                        else '[]'::jsonb
                      end
                    ) with ordinality as e(field, ordinality)
              where jsonb_typeof(field) = 'object'
           ),
           '[]'::jsonb
         )
       )
 where t.ticket_fields is null
   and t.customer_service_config ? 'ticketFields';

-- 2b. Teams that never had the key still need the canonical standard block, so
--     the column fully describes a ticket for every team.
update public.teams
   set ticket_fields = jsonb_build_object(
         'standard', jsonb_build_array(
           jsonb_build_object('key','name',     'label','Name',     'type','text',  'required',true),
           jsonb_build_object('key','email',    'label','Email',    'type','email', 'required',true),
           jsonb_build_object('key','phone',    'label','Phone',    'type','phone', 'required',true),
           jsonb_build_object('key','complaint','label','Complaint','type','text',  'required',true)
         ),
         'additional', '[]'::jsonb
       )
 where ticket_fields is null;

-- 3. Strip the legacy key. RUN LAST, AFTER the app code that reads
--    teams.ticket_fields is deployed. Until then leave it: the fallback in
--    mergeTicketFields() keeps both old and new code working.
--
--    The gate aborts unless every team about to be stripped already has a
--    populated new column and a backup row.
--
-- do $$
-- declare
--   unsafe int;
-- begin
--   select count(*) into unsafe
--     from public.teams t
--    where t.customer_service_config ? 'ticketFields'
--      and (
--        t.ticket_fields is null
--        or not exists (
--          select 1 from public.teams_ticket_fields_backup_20260727 b
--           where b.team_id = t.id
--             and b.ticket_fields = (t.customer_service_config -> 'ticketFields')
--        )
--      );
--   if unsafe > 0 then
--     raise exception 'Aborting strip: % team(s) not fully backfilled/backed up', unsafe;
--   end if;
-- end $$;
--
-- update public.teams
--    set customer_service_config = customer_service_config - 'ticketFields'
--  where customer_service_config ? 'ticketFields';

-- Rollback (restore the blob key from the backup table):
--
-- update public.teams t
--    set customer_service_config =
--          coalesce(t.customer_service_config, '{}'::jsonb)
--          || jsonb_build_object('ticketFields', b.ticket_fields)
--   from public.teams_ticket_fields_backup_20260727 b
--  where b.team_id = t.id
--    and b.ticket_fields is not null;
