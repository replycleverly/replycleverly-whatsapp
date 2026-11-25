-- The members domain gets its own org-scoped permissions by RENAMING the
-- existing users.* slugs (supersedes the earlier standalone members.manage
-- slug):
--   users.view   -> members.view    (allowed_scope ORG)
--   users.manage -> members.manage  (allowed_scope ORG)
-- Access to /dashboard/settings/members requires members.view (manage
-- implies view via the hierarchy). Adding members requires members.manage —
-- and since the scope is ORG, only organization-level users can ever hold
-- these; owner and admins hold them implicitly.

-- 1. Remove the superseded standalone slug from the previous approach.
DELETE FROM public.permission_slug_hierarchy
 WHERE parent_permission_slug = 'members.manage'
    OR child_permission_slug = 'members.manage';
DELETE FROM public.role_permissions WHERE permission_slug = 'members.manage';
DELETE FROM public.permission_slugs WHERE slug = 'members.manage';

-- 2. Create the renamed slugs (FKs are NO ACTION on update, so rename =
--    insert new -> repoint references -> delete old).
INSERT INTO public.permission_slugs (slug, category, label, description, allowed_scope) VALUES
  ('members.view', 'Members', 'View Members',
   'View org-level and team-level members.', 'ORG'),
  ('members.manage', 'Members', 'Manage Members',
   'Add and manage org-level or team-level members.', 'ORG')
ON CONFLICT (slug) DO NOTHING;

-- 3. Repoint role grants and the implication hierarchy.
UPDATE public.role_permissions SET permission_slug = 'members.view'   WHERE permission_slug = 'users.view';
UPDATE public.role_permissions SET permission_slug = 'members.manage' WHERE permission_slug = 'users.manage';
UPDATE public.permission_slug_hierarchy SET parent_permission_slug = 'members.view'   WHERE parent_permission_slug = 'users.view';
UPDATE public.permission_slug_hierarchy SET parent_permission_slug = 'members.manage' WHERE parent_permission_slug = 'users.manage';
UPDATE public.permission_slug_hierarchy SET child_permission_slug  = 'members.view'   WHERE child_permission_slug  = 'users.view';
UPDATE public.permission_slug_hierarchy SET child_permission_slug  = 'members.manage' WHERE child_permission_slug  = 'users.manage';

-- 4. Drop the old slugs.
DELETE FROM public.permission_slugs WHERE slug IN ('users.view', 'users.manage');

-- 5. Enforce the ORG scope on existing data: members permissions may not
--    live on TEAM-scoped roles.
DELETE FROM public.role_permissions rp
 USING public.roles r
 WHERE rp.role_id = r.id
   AND r.scope = 'TEAM'
   AND rp.permission_slug IN ('members.view', 'members.manage');
