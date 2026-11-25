-- Unify permission slugs to one dot format: `category.view` / `category.manage`
-- (+ dedicated export slugs), replacing the mixed `module:read`/`module:edit`
-- and `settings.x.view`/`settings.x.edit` conventions.
--
-- Safe to run because role_permissions_assignment and user_permission_map are
-- empty (verified before this migration) — there are no granted slugs to remap.
-- If grants exist when this runs, the FK on role_permissions_assignment
-- (ON DELETE RESTRICT) makes the DELETE below fail loudly instead of silently
-- dropping grants.

DELETE FROM permission_hierarchy;
DELETE FROM user_permissions;
DELETE FROM permission_resources;

-- ── Categories ──────────────────────────────────────────────────────────────

INSERT INTO permission_resources (name) VALUES
    ('dashboard'),
    ('alerts'),
    ('conversations'),
    ('reviews'),
    ('tickets'),
    ('ai_setup'),
    ('crm'),
    ('marketing'),
    ('reports'),
    ('users'),
    ('roles'),
    ('settings');

-- ── Permission slugs ────────────────────────────────────────────────────────

INSERT INTO user_permissions (slug, resource, display_name, description) VALUES
    ('dashboard.view',       'dashboard',     'View Dashboard',       'Overview metrics and home view.'),
    ('alerts.view',          'alerts',        'View Alerts',          'Alert rules and notifications.'),
    ('alerts.manage',        'alerts',        'Manage Alerts',        'Alert rules and notifications.'),
    ('conversations.view',   'conversations', 'View Conversations',   'Inbox conversations and replies.'),
    ('conversations.manage', 'conversations', 'Manage Conversations', 'Inbox conversations and replies.'),
    ('reviews.view',         'reviews',       'View Reviews',         'Incoming customer reviews to triage.'),
    ('reviews.manage',       'reviews',       'Manage Reviews',       'Incoming customer reviews to triage.'),
    ('tickets.view',         'tickets',       'View Tickets',         'Support tickets and their lifecycle.'),
    ('tickets.manage',       'tickets',       'Manage Tickets',       'Support tickets and their lifecycle.'),
    ('ai_setup.view',        'ai_setup',      'View AI Setup',        'AI Agent, Customer Service and Customer Reviews configuration.'),
    ('ai_setup.manage',      'ai_setup',      'Manage AI Setup',      'AI Agent, Customer Service and Customer Reviews configuration.'),
    ('crm.view',             'crm',           'View CRM',             'Customer contacts and CRM records.'),
    ('crm.manage',           'crm',           'Manage CRM',           'Customer contacts and CRM records.'),
    ('contacts.export',      'crm',           'Export Contacts',      'Export customer contact data.'),
    ('marketing.view',       'marketing',     'View Marketing',       'Campaigns and marketing tools.'),
    ('marketing.manage',     'marketing',     'Manage Marketing',     'Campaigns and marketing tools.'),
    ('reports.view',         'reports',       'View Reports',         'Analytics and reporting.'),
    ('reports.export',       'reports',       'Export Reports',       'Export analytics and report data.'),
    ('users.view',           'users',         'View Users',           'Team members and their access.'),
    ('users.manage',         'users',         'Manage Users',         'Team members and their access.'),
    ('roles.view',           'roles',         'View Roles',           'Roles and their permissions.'),
    ('roles.manage',         'roles',         'Manage Roles',         'Roles and their permissions.'),
    ('settings.view',        'settings',      'View Settings',        'Business settings, branding and SSO.'),
    ('settings.manage',      'settings',      'Manage Settings',      'Business settings, branding and SSO.');

-- ── Hierarchy: manage/export imply view ─────────────────────────────────────

INSERT INTO permission_hierarchy (parent_permission_slug, child_permission_slug) VALUES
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
    ('settings.manage',      'settings.view');
