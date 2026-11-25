-- RBAC v2 seed: built-in system roles (is_system = TRUE, org_id NULL,
-- undeletable). Both are TEAM-scoped — assigned per team via
-- user_team_assignments.
--
--  Admin      → every catalog permission.
--  Live Agent → conversations + tickets (view/manage), dashboard.view,
--               crm.view ("manage implies view" hierarchy covers the rest).
--
-- created_by is NOT NULL, so seeds attribute to the platform owner's profile.
-- Idempotent: role inserts are guarded by NOT EXISTS, grants by ON CONFLICT.

INSERT INTO public.roles (id, name, scope, description, is_system, org_id, created_by)
SELECT gen_random_uuid(), 'Admin', 'TEAM',
       'System role: full access to every module.',
       TRUE, NULL, 'bcd20864-65d3-43d0-b5d5-5164939d2a25'
WHERE NOT EXISTS (
  SELECT 1 FROM public.roles WHERE name = 'Admin' AND is_system
);

INSERT INTO public.roles (id, name, scope, description, is_system, org_id, created_by)
SELECT gen_random_uuid(), 'Live Agent', 'TEAM',
       'System role: handle live conversations and tickets.',
       TRUE, NULL, 'bcd20864-65d3-43d0-b5d5-5164939d2a25'
WHERE NOT EXISTS (
  SELECT 1 FROM public.roles WHERE name = 'Live Agent' AND is_system
);

-- Admin → every active permission slug.
INSERT INTO public.role_permissions (role_id, permission_slug)
SELECT r.id, p.slug
FROM public.roles r
CROSS JOIN public.permission_slugs p
WHERE r.name = 'Admin' AND r.is_system AND p.is_active
ON CONFLICT (role_id, permission_slug) DO NOTHING;

-- Live Agent → conversation/ticket handling plus dashboard & CRM visibility.
INSERT INTO public.role_permissions (role_id, permission_slug)
SELECT r.id, s.slug
FROM public.roles r
JOIN (VALUES
  ('dashboard.view'),
  ('conversations.view'),
  ('conversations.manage'),
  ('tickets.view'),
  ('tickets.manage'),
  ('crm.view')
) AS s(slug) ON TRUE
WHERE r.name = 'Live Agent' AND r.is_system
ON CONFLICT (role_id, permission_slug) DO NOTHING;
