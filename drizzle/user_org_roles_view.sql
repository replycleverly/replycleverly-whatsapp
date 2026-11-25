-- RBAC v2: org-level users are identified by user_profile.global_role_id
-- (non-null = org level, null = team level; team_id no longer decides level).
--
-- user_org_roles validates the pointer: a user appears here only when their
-- global_role_id references a real, active, non-deleted role with scope 'ORG'
-- that belongs to their org (or is a system role). Org-level permission
-- loading reads through this view, so a stale/deactivated/foreign role
-- silently grants nothing.

CREATE VIEW public.user_org_roles AS
SELECT
  up.id       AS user_id,
  up.org_id   AS org_id,
  r.id        AS role_id,
  r.name      AS role_name,
  r.is_system AS role_is_system
FROM public.user_profile up
JOIN public.roles r ON r.id = up.global_role_id
WHERE r.scope = 'ORG'
  AND r.is_active
  AND NOT r.is_deleted
  AND (r.org_id = up.org_id OR r.is_system);

-- System ORG role for organization administrators (all catalog permissions).
INSERT INTO public.roles (id, name, scope, description, is_system, org_id, created_by)
SELECT gen_random_uuid(), 'Organization Admin', 'ORG',
       'System role: full org-level access to every module.',
       TRUE, NULL, NULL
WHERE NOT EXISTS (
  SELECT 1 FROM public.roles WHERE name = 'Organization Admin' AND is_system
);

INSERT INTO public.role_permissions (role_id, permission_slug)
SELECT r.id, p.slug
FROM public.roles r
CROSS JOIN public.permission_slugs p
WHERE r.name = 'Organization Admin' AND r.is_system AND p.is_active
ON CONFLICT (role_id, permission_slug) DO NOTHING;

-- Backfill: org owners are org-level users, so their profiles get the
-- Organization Admin global role (without this there would be zero org-level
-- users after the level rule changes to global_role_id).
UPDATE public.user_profile up
SET global_role_id = (
  SELECT id FROM public.roles WHERE name = 'Organization Admin' AND is_system
)
FROM public.organizations o
WHERE o.owner_id = up.id
  AND up.global_role_id IS NULL;
