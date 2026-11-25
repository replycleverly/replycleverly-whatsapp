-- Permissions for the new Agent Groups screen (/dashboard/settings/agent-groups):
--   agent_group.view   -> open the page, see groups and their members
--   agent_group.manage -> create/edit/delete groups and manage memberships
--                         (implies view via the hierarchy)
-- Scope BOTH: grantable to org-level and team-level members; team-level
-- holders are limited to their own teams by the team-resolution layer.
-- The data-driven permission catalog picks the new "Agent Groups" module up
-- automatically (category + .view/.manage suffixes + sort_order).

INSERT INTO public.permission_slugs (slug, category, label, description, allowed_scope, sort_order) VALUES
  ('agent_group.view', 'Agent Groups', 'View Agent Groups',
   'See agent groups and their members.', 'BOTH', 106),
  ('agent_group.manage', 'Agent Groups', 'Manage Agent Groups',
   'Create agent groups and manage their members.', 'BOTH', 106)
ON CONFLICT (slug) DO NOTHING;

INSERT INTO public.permission_slug_hierarchy (parent_permission_slug, child_permission_slug)
VALUES ('agent_group.manage', 'agent_group.view')
ON CONFLICT DO NOTHING;
