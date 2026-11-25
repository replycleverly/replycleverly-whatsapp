-- Move per-business SMTP config out of teams.customer_service_config into a
-- dedicated teams.email_config jsonb column, and move the SMTP password into
-- Supabase Vault (secret name `smtp_<team_id>`).
--
-- Idempotent and ORDER-SENSITIVE: steps 2 and 3 read customer_service_config,
-- so the strip (step 4) MUST be last. Deploy the app code (which reads
-- email_config with a legacy fallback) BEFORE running step 4.

-- 1. Column + extension.
create extension if not exists supabase_vault;
alter table public.teams add column if not exists email_config jsonb;

-- 2. Backfill non-secret SMTP settings (drop the password key).
update public.teams
   set email_config = jsonb_build_object(
     'smtp',
     coalesce(customer_service_config->'smtp', '{}'::jsonb) - 'password'
   )
 where email_config is null
   and customer_service_config ? 'smtp';

-- 3. Move each non-empty plaintext password into Vault (skip AES envelopes and
--    teams already migrated).
do $$
declare
  r record;
begin
  for r in
    select t.id as id,
           t.customer_service_config->'smtp'->>'password' as pw
      from public.teams t
     where coalesce(t.customer_service_config->'smtp'->>'password', '') <> ''
       and left(t.customer_service_config->'smtp'->>'password', 7) <> 'enc:v1:'
       and not exists (
         select 1 from vault.secrets s where s.name = 'smtp_' || t.id
       )
  loop
    perform vault.create_secret(r.pw, 'smtp_' || r.id, 'SMTP password for team ' || r.id);
  end loop;
end $$;

-- 4. Strip smtp from the old blob (RUN LAST, after code is deployed).
update public.teams
   set customer_service_config = customer_service_config - 'smtp'
 where customer_service_config ? 'smtp';
