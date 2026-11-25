-- Org owners are ORG-level accounts: they operate across the whole org (team
-- selector, all teams' settings). Provisioning previously left them at the
-- 'TEAM' default, which pinned single-team owners to their master team and
-- would hide the team selector on multi-team orgs. Backfill + provisioning
-- now sets user_level = 'ORG' for owners (lib/onboarding/provision.ts).

UPDATE public.user_profile up
SET user_level = 'ORG'
FROM public.organizations o
WHERE o.owner_id = up.id
  AND up.user_level <> 'ORG';
