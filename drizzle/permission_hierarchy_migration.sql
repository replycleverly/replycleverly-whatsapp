-- Data-driven permission hierarchy.
--
-- 1. Rebuilds permission_hierarchy as a parent → child implication table
--    (the previous resource → actions[] shape was never used or populated).
-- 2. Seeds user_permissions with every slug the app grants today, so the
--    existing FKs from role_permissions_assignment / user_permission_map
--    resolve (user_permissions was empty, which made those inserts fail).
-- 3. Seeds the implication rows: an `:edit` / `.edit` slug implies its
--    `:read` / `.view` counterpart, and settings.business.create implies
--    settings.business.view.
--
-- Adding a new implication later is a data change only, e.g.:
--   INSERT INTO permission_hierarchy VALUES ('marketing:export', 'marketing:read');

DROP TABLE IF EXISTS permission_hierarchy;

CREATE TABLE permission_hierarchy (
    parent_permission_slug TEXT NOT NULL
        REFERENCES user_permissions(slug) ON DELETE CASCADE,
    child_permission_slug TEXT NOT NULL
        REFERENCES user_permissions(slug) ON DELETE CASCADE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (parent_permission_slug, child_permission_slug),
    CHECK (parent_permission_slug <> child_permission_slug)
);

COMMENT ON TABLE permission_hierarchy IS
    'Permission implications: granting the parent slug also grants the child slug (transitively). Read at access-check time by expandPermissionSlugs().';

-- ── Resources (category grouping for user_permissions) ─────────────────────

INSERT INTO permission_resources (name) VALUES
    ('dashboard'),
    ('conversations'),
    ('tickets'),
    ('contacts'),
    ('review-inbox'),
    ('ai-setup'),
    ('marketing'),
    ('reports'),
    ('live-agents'),
    ('labels'),
    ('canned-responses'),
    ('integrations'),
    ('billing'),
    ('settings-members'),
    ('settings')
ON CONFLICT (name) DO NOTHING;

-- ── Permission slugs (catalog modules: read + edit each) ───────────────────

INSERT INTO user_permissions (slug, resource, display_name, description) VALUES
    ('dashboard:read',        'dashboard',        'Dashboard — Read',         'Overview metrics and home view.'),
    ('dashboard:edit',        'dashboard',        'Dashboard — Edit',         'Overview metrics and home view.'),
    ('conversations:read',    'conversations',    'Conversations — Read',     'Inbox conversations and replies.'),
    ('conversations:edit',    'conversations',    'Conversations — Edit',     'Inbox conversations and replies.'),
    ('tickets:read',          'tickets',          'Tickets — Read',           'Support tickets and their lifecycle.'),
    ('tickets:edit',          'tickets',          'Tickets — Edit',           'Support tickets and their lifecycle.'),
    ('contacts:read',         'contacts',         'Contacts (CRM) — Read',    'Customer contacts and CRM records.'),
    ('contacts:edit',         'contacts',         'Contacts (CRM) — Edit',    'Customer contacts and CRM records.'),
    ('review-inbox:read',     'review-inbox',     'Review Inbox — Read',      'Incoming customer reviews to triage.'),
    ('review-inbox:edit',     'review-inbox',     'Review Inbox — Edit',      'Incoming customer reviews to triage.'),
    ('ai-setup:read',         'ai-setup',         'AI Setup — Read',          'AI Agent, Customer Service and Customer Reviews configuration.'),
    ('ai-setup:edit',         'ai-setup',         'AI Setup — Edit',          'AI Agent, Customer Service and Customer Reviews configuration.'),
    ('marketing:read',        'marketing',        'Marketing — Read',         'Campaigns and marketing tools.'),
    ('marketing:edit',        'marketing',        'Marketing — Edit',         'Campaigns and marketing tools.'),
    ('reports:read',          'reports',          'Reports — Read',           'Analytics and reporting.'),
    ('reports:edit',          'reports',          'Reports — Edit',           'Analytics and reporting.'),
    ('live-agents:read',      'live-agents',      'Live Agents — Read',       'Live agent presence and routing.'),
    ('live-agents:edit',      'live-agents',      'Live Agents — Edit',       'Live agent presence and routing.'),
    ('labels:read',           'labels',           'Labels — Read',            'Conversation and contact labels.'),
    ('labels:edit',           'labels',           'Labels — Edit',            'Conversation and contact labels.'),
    ('canned-responses:read', 'canned-responses', 'Canned Responses — Read',  'Saved reply templates.'),
    ('canned-responses:edit', 'canned-responses', 'Canned Responses — Edit',  'Saved reply templates.'),
    ('integrations:read',     'integrations',     'Integrations — Read',      'Connected channels and third-party integrations.'),
    ('integrations:edit',     'integrations',     'Integrations — Edit',      'Connected channels and third-party integrations.'),
    ('billing:read',          'billing',          'Billing — Read',           'Plan, invoices and payment methods.'),
    ('billing:edit',          'billing',          'Billing — Edit',           'Plan, invoices and payment methods.'),
    ('settings-members:read', 'settings-members', 'Settings / Members — Read','Team members, roles and business settings.'),
    ('settings-members:edit', 'settings-members', 'Settings / Members — Edit','Team members, roles and business settings.')
ON CONFLICT (slug) DO NOTHING;

-- ── Permission slugs (business / settings pages) ───────────────────────────

INSERT INTO user_permissions (slug, resource, display_name, description) VALUES
    ('settings.business.view',   'settings', 'Business Settings — View',   'View businesses in organization settings.'),
    ('settings.business.create', 'settings', 'Business Settings — Create', 'Create new businesses.'),
    ('settings.business.edit',   'settings', 'Business Settings — Edit',   'Edit businesses in organization settings.'),
    ('settings.members.view',    'settings', 'Members — View',             'View team members.'),
    ('settings.members.edit',    'settings', 'Members — Edit',             'Manage team members.'),
    ('settings.roles.view',      'settings', 'Roles — View',               'View roles and permissions.'),
    ('settings.roles.edit',      'settings', 'Roles — Edit',               'Manage roles and permissions.'),
    ('settings.branding.view',   'settings', 'Branding — View',            'View whitelabel branding settings.'),
    ('settings.branding.edit',   'settings', 'Branding — Edit',            'Manage whitelabel branding settings.'),
    ('settings.sso.view',        'settings', 'SSO — View',                 'View single sign-on settings.'),
    ('settings.sso.edit',        'settings', 'SSO — Edit',                 'Manage single sign-on settings.'),
    ('settings.ai_agent.edit',   'settings', 'AI Agent — Edit',            'Edit AI Agent settings.')
ON CONFLICT (slug) DO NOTHING;

-- ── Hierarchy: edit implies read / view ─────────────────────────────────────

INSERT INTO permission_hierarchy (parent_permission_slug, child_permission_slug) VALUES
    ('dashboard:edit',           'dashboard:read'),
    ('conversations:edit',       'conversations:read'),
    ('tickets:edit',             'tickets:read'),
    ('contacts:edit',            'contacts:read'),
    ('review-inbox:edit',        'review-inbox:read'),
    ('ai-setup:edit',            'ai-setup:read'),
    ('marketing:edit',           'marketing:read'),
    ('reports:edit',             'reports:read'),
    ('live-agents:edit',         'live-agents:read'),
    ('labels:edit',              'labels:read'),
    ('canned-responses:edit',    'canned-responses:read'),
    ('integrations:edit',        'integrations:read'),
    ('billing:edit',             'billing:read'),
    ('settings-members:edit',    'settings-members:read'),
    ('settings.business.edit',   'settings.business.view'),
    ('settings.business.create', 'settings.business.view'),
    ('settings.members.edit',    'settings.members.view'),
    ('settings.roles.edit',      'settings.roles.view'),
    ('settings.branding.edit',   'settings.branding.view'),
    ('settings.sso.edit',        'settings.sso.view')
ON CONFLICT DO NOTHING;
