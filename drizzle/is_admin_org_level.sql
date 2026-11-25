-- Decision (2026-07-16): tenant admins are ALWAYS org-level users.
-- is_admin = true implies user_level = 'ORG' — an admin operates across the
-- whole org (team selector, every team's settings), so the team-scoping layer
-- (validateRequestedTeamId, getInitialDashboardTeamState) never needs an
-- is_admin exception. Enforced here with a CHECK; application code sets
-- user_level accordingly when granting/revoking the rank.

UPDATE public.user_profile
SET user_level = 'ORG'
WHERE is_admin = true
  AND user_level <> 'ORG';

ALTER TABLE public.user_profile
  ADD CONSTRAINT user_profile_admin_is_org_level
  CHECK (NOT is_admin OR user_level = 'ORG');
