-- user_profile.auth_id → auth.users(id) ON DELETE SET NULL.
--
-- "auth_id IS NULL means the user was deleted" is a rule the whole app already
-- reads: seven loaders gate on `.not("auth_id", "is", null)` before they will
-- treat a profile as a live user (lib/profile/queries.ts,
-- lib/access/route-guard.ts, lib/team/validation.ts, lib/business/queries.ts,
-- lib/business/team-detail/queries.ts, lib/profile/actions.ts).
--
-- Nothing WROTE that null, though. There was no constraint between this column
-- and auth.users, so deleting an auth user left the profile pointing at an id
-- that no longer resolves — a row that is dead in Auth but still passes every
-- one of those gates. Each deletion path had to remember to null the column by
-- hand, and any path that forgot (or half-failed) minted another ghost.
--
-- A foreign key makes the invariant true by construction instead: the column
-- either points at a real auth user or is NULL, and Postgres — not application
-- code — is what nulls it the moment the auth user goes.
--
-- ON DELETE SET NULL, not CASCADE: the profile row must SURVIVE its auth user.
-- It carries org membership, team assignments, conversation custody and audit
-- attribution, and rows all over the schema FK to user_profile.id. Cascading
-- would delete the person's history along with their login.
--
-- Precedent: public.admin_users.auth_id already carries exactly this
-- constraint (admin_users_auth_id_fkey). user_profile is the outlier.
--
-- DEPLOY ORDERING: lands BEFORE the build that stops nulling auth_id in
-- application code. Applied in the other order, neither the app nor the
-- database would be nulling it in between. Landing it early is harmless — the
-- app writing a null the database was going to write anyway is a no-op.
--
-- Idempotent: the backfill is a no-op once clean, and the constraint is
-- guarded on pg_constraint.

-- Orphans first — ADD CONSTRAINT validates existing rows and would fail on
-- them. These ARE the ghosts described above (dev had 4, all with
-- is_active = true, still passing every auth gate despite having no auth user
-- to sign in as), so this backfill is the cleanup as much as it is the
-- precondition. is_active/status are deliberately left alone: this migration
-- fixes the dangling reference, and inventing a deletion decision for rows
-- whose history it cannot see is not its call.
update public.user_profile up
   set auth_id = null,
       updated_at = now()
 where up.auth_id is not null
   and not exists (
     select 1 from auth.users au where au.id = up.auth_id
   );

-- Plain (validated) ADD CONSTRAINT rather than NOT VALID + VALIDATE: the row
-- count here is customers, not events, and the scan under a brief
-- SHARE ROW EXCLUSIVE lock is far cheaper than shipping a constraint that
-- silently tolerates the very rows it exists to prevent.
do $$
begin
  if not exists (
    select 1
      from pg_constraint
     where conname = 'user_profile_auth_id_fkey'
       and conrelid = 'public.user_profile'::regclass
  ) then
    alter table public.user_profile
      add constraint user_profile_auth_id_fkey
      foreign key (auth_id) references auth.users(id) on delete set null;
  end if;
end
$$;

comment on column public.user_profile.auth_id is
  'Supabase auth.users id this profile signs in as. NULL means the auth user was deleted — enforced by user_profile_auth_id_fkey (ON DELETE SET NULL), not by application code.';
