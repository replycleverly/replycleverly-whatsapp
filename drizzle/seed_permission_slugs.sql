-- RBAC v2 seed: permission catalog + "manage/export implies view" hierarchy.
-- Mirrors PERMISSION_CATALOG in lib/business/team-detail/permission-catalog.ts.
-- Idempotent: re-running updates labels/descriptions, never duplicates.

INSERT INTO public.permission_slugs (slug, category, label, description, allowed_scope) VALUES
  ('dashboard.view',       'Dashboard',     'View Dashboard',       'Overview metrics and home view.',                                  'BOTH'),
  ('alerts.view',          'Alerts',        'View Alerts',          'Alert rules and notifications.',                                   'BOTH'),
  ('alerts.manage',        'Alerts',        'Manage Alerts',        'Create and edit alert rules and notifications.',                   'BOTH'),
  ('conversations.view',   'Conversations', 'View Conversations',   'Inbox conversations and replies.',                                 'BOTH'),
  ('conversations.manage', 'Conversations', 'Manage Conversations', 'Reply to, assign and close inbox conversations.',                  'BOTH'),
  ('reviews.view',         'Reviews',       'View Reviews',         'Incoming customer reviews to triage.',                             'BOTH'),
  ('reviews.manage',       'Reviews',       'Manage Reviews',       'Reply to and manage customer reviews.',                            'BOTH'),
  ('tickets.view',         'Tickets',       'View Tickets',         'Support tickets and their lifecycle.',                             'BOTH'),
  ('tickets.manage',       'Tickets',       'Manage Tickets',       'Create, assign and resolve support tickets.',                      'BOTH'),
  ('ai_setup.view',        'AI Setup',      'View AI Setup',        'AI Agent, Customer Service and Customer Reviews configuration.',   'BOTH'),
  ('ai_setup.manage',      'AI Setup',      'Manage AI Setup',      'Edit AI Agent, Customer Service and Customer Reviews configuration.', 'BOTH'),
  ('crm.view',             'CRM',           'View CRM',             'Customer contacts and CRM records.',                               'BOTH'),
  ('crm.manage',           'CRM',           'Manage CRM',           'Create and edit customer contacts and CRM records.',               'BOTH'),
  ('contacts.export',      'CRM',           'Export Contacts',      'Export customer contact data (sensitive).',                        'BOTH'),
  ('marketing.view',       'Marketing',     'View Marketing',       'Campaigns and marketing tools.',                                   'BOTH'),
  ('marketing.manage',     'Marketing',     'Manage Marketing',     'Create and run campaigns and marketing tools.',                    'BOTH'),
  ('reports.view',         'Reports',       'View Reports',         'Analytics and reporting.',                                         'BOTH'),
  ('reports.export',       'Reports',       'Export Reports',       'Export analytics and reporting data (sensitive).',                 'BOTH'),
  ('users.view',           'Users',         'View Users',           'Team members and their access.',                                   'BOTH'),
  ('users.manage',         'Users',         'Manage Users',         'Invite, edit and remove team members.',                            'BOTH'),
  ('roles.view',           'Roles',         'View Roles',           'Roles and their permissions.',                                     'BOTH'),
  ('roles.manage',         'Roles',         'Manage Roles',         'Create and edit roles and their permissions.',                     'BOTH'),
  ('settings.view',        'Settings',      'View Settings',        'Business settings, branding and SSO.',                             'BOTH'),
  ('settings.manage',      'Settings',      'Manage Settings',      'Edit business settings, branding and SSO.',                        'BOTH')
ON CONFLICT (slug) DO UPDATE SET
  category = EXCLUDED.category,
  label = EXCLUDED.label,
  description = EXCLUDED.description,
  allowed_scope = EXCLUDED.allowed_scope,
  is_active = TRUE;

-- Parent implies child (transitively expanded at access-check time):
-- holding manage/export also grants the module's view.
INSERT INTO public.permission_slug_hierarchy (parent_permission_slug, child_permission_slug) VALUES
  ('alerts.manage',        'alerts.view'),
  ('conversations.manage', 'conversations.view'),
  ('reviews.manage',       'reviews.view'),
  ('tickets.manage',       'tickets.view'),
  ('ai_setup.manage',      'ai_setup.view'),
  ('crm.manage',           'crm.view'),
  ('contacts.export',      'crm.view'),
  ('marketing.manage',     'marketing.view'),
  ('reports.export',       'reports.view'),
  ('users.manage',         'users.view'),
  ('roles.manage',         'roles.view'),
  ('settings.manage',      'settings.view')
ON CONFLICT (parent_permission_slug, child_permission_slug) DO UPDATE SET
  is_active = TRUE;
