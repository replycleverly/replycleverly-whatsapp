-- Dedicated permissions for the Live Agents page (supersedes the short-lived
-- "members.* scoped BOTH" approach, which is reverted here):
--   live_agent.view   -> open /dashboard/settings/live-agents, see the roster
--   live_agent.manage -> mutate the page (enable/disable, capacity, block,
--                        others' presence) — implies view via the hierarchy.
-- Scope BOTH: grantable to org-level and team-level members alike; team-level
-- holders stay limited to their own teams by the team-resolution layer.
-- members.view / members.manage go back to ORG-only and gate ONLY the
-- Members page.

-- 1. Revert members.* to org-only and strip any TEAM-role grants made while
--    the scope was briefly BOTH.
UPDATE public.permission_slugs
SET allowed_scope = 'ORG', updated_at = now()
WHERE slug IN ('members.view', 'members.manage');

DELETE FROM public.role_permissions rp
 USING public.roles r
 WHERE rp.role_id = r.id
   AND r.scope = 'TEAM'
   AND rp.permission_slug IN ('members.view', 'members.manage');

-- 2. The new live-agent slugs (one catalog module, category "Live Agents").
INSERT INTO public.permission_slugs (slug, category, label, description, allowed_scope, sort_order) VALUES
  ('live_agent.view', 'Live Agents', 'View Live Agents',
   'See the live-agent roster and toggle your own presence.', 'BOTH', 105),
  ('live_agent.manage', 'Live Agents', 'Manage Live Agents',
   'Enable or disable agents, set capacity and manage presence.', 'BOTH', 105)
ON CONFLICT (slug) DO NOTHING;

INSERT INTO public.permission_slug_hierarchy (parent_permission_slug, child_permission_slug)
VALUES ('live_agent.manage', 'live_agent.view')
ON CONFLICT DO NOTHING;
