-- ReplyCleverly — tenant rank model: org owner > admin > member.
-- user_profile.is_super_admin was dead tenant-side (selected into the profile,
-- consumed nowhere; the PLATFORM panel uses admin_users.is_super_admin, which
-- is untouched). Repurpose it as is_admin: the tenant-admin rank flag.
--  * Permission checks short-circuit on it (admins hold every resource
--    permission, like the org owner) — see lib/business/permissions.ts.
--  * Rank rules: admins can only be enabled/disabled/blocked by the org
--    owner; the owner is untouchable from the tenant dashboard (platform
--    admin panel only); nobody can act on their own account.
ALTER TABLE public.user_profile RENAME COLUMN is_super_admin TO is_admin;

COMMENT ON COLUMN public.user_profile.is_admin IS
  'Tenant admin rank (org owner > admin > member). Admins hold every permission; only the org owner may manage admin accounts.';

-- Backfill: holders of the system admin roles are admins.
UPDATE public.user_profile up
SET is_admin = true
FROM public.roles r
WHERE r.id = up.global_role_id
  AND r.is_system = true
  AND r.name IN ('Admin', 'Organization Admin');

UPDATE public.user_profile up
SET is_admin = true
FROM public.user_team_assignments uta
JOIN public.roles r ON r.id = uta.role_id
WHERE uta.user_id = up.id
  AND r.is_system = true
  AND r.name IN ('Admin', 'Organization Admin')
  AND up.is_admin = false;
