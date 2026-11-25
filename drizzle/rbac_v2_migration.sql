-- RBAC v2: replace the old permission/role tables with the new
-- permission_slugs / roles / user_team_assignments model.
--
-- Drops (old model):
--   user_permission_map          → gone (direct user grants removed; permissions flow through roles)
--   role_permissions_assignment  → role_permissions
--   permission_hierarchy         → permission_slug_hierarchy
--   organization_members         → user_team_assignments (org membership derives from user_profile.org_id)
--   organization_roles           → roles
--   user_permissions             → permission_slugs
--   permission_resources         → permission_slugs.category
--
-- Requires: citext extension (installed), set_updated_at() function (exists),
--           permission_scope enum (exists: ORG, TEAM, BOTH).

BEGIN;

-- ==========================================
-- DROP OLD TABLES (dependents first)
-- ==========================================
DROP TABLE IF EXISTS public.user_permission_map;
DROP TABLE IF EXISTS public.role_permissions_assignment;
DROP TABLE IF EXISTS public.permission_hierarchy;
DROP TABLE IF EXISTS public.organization_members;
DROP TABLE IF EXISTS public.organization_roles;
DROP TABLE IF EXISTS public.user_permissions;
DROP TABLE IF EXISTS public.permission_resources;

-- ==========================================
-- ENUMS
-- ==========================================
-- permission_scope (ORG, TEAM, BOTH) already exists and is reused as-is.
CREATE TYPE public.role_scope AS ENUM ('ORG', 'TEAM');

-- ==========================================
-- PERMISSIONS & HIERARCHY
-- ==========================================
CREATE TABLE public.permission_slugs (
    slug CITEXT NOT NULL PRIMARY KEY,
    category TEXT NOT NULL,
    label TEXT NOT NULL,
    description TEXT,
    -- Restricts where this permission can be assigned
    allowed_scope permission_scope NOT NULL,
    is_active BOOLEAN DEFAULT TRUE NOT NULL,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP NOT NULL,
    updated_at TIMESTAMP DEFAULT NULL
);

CREATE TRIGGER set_updated_at
BEFORE UPDATE ON public.permission_slugs
FOR EACH ROW
EXECUTE FUNCTION set_updated_at();

CREATE TABLE public.permission_slug_hierarchy (
    parent_permission_slug CITEXT REFERENCES public.permission_slugs(slug) ON DELETE CASCADE,
    child_permission_slug CITEXT REFERENCES public.permission_slugs(slug) ON DELETE CASCADE,
    is_active BOOLEAN DEFAULT TRUE NOT NULL,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP NOT NULL,
    updated_at TIMESTAMP DEFAULT NULL,
    PRIMARY KEY (parent_permission_slug, child_permission_slug)
);

CREATE TRIGGER set_updated_at
BEFORE UPDATE ON public.permission_slug_hierarchy
FOR EACH ROW
EXECUTE FUNCTION set_updated_at();

-- ==========================================
-- ROLES
-- ==========================================
CREATE TABLE public.roles (
    id UUID PRIMARY KEY,
    name TEXT NOT NULL,
    is_active BOOLEAN DEFAULT TRUE NOT NULL,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP NOT NULL,
    created_by UUID REFERENCES public.user_profile(id) ON DELETE CASCADE NOT NULL,
    updated_at TIMESTAMP DEFAULT NULL,
    updated_by UUID REFERENCES public.user_profile(id) ON DELETE CASCADE NULL,
    -- Forces the role to be strictly for Global use or Team use
    scope role_scope NOT NULL,
    description TEXT,
    -- If true, the role is a system role and cannot be deleted
    is_system BOOLEAN DEFAULT FALSE NOT NULL,
    org_id UUID REFERENCES public.organizations(id) ON DELETE CASCADE NULL, -- NULL for system roles
    is_deleted BOOLEAN DEFAULT FALSE NOT NULL,
    deleted_at TIMESTAMP DEFAULT NULL,
    deleted_by UUID REFERENCES public.user_profile(id) ON DELETE CASCADE NULL
);

CREATE INDEX idx_roles_org ON public.roles (org_id) WHERE is_deleted = FALSE;

CREATE TABLE public.role_permissions (
    role_id UUID REFERENCES public.roles(id) ON DELETE CASCADE,
    permission_slug CITEXT REFERENCES public.permission_slugs(slug) ON DELETE CASCADE,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP NOT NULL,
    PRIMARY KEY (role_id, permission_slug)
);

-- ==========================================
-- USER ASSIGNMENTS (The Junction Table)
-- ==========================================
CREATE TABLE public.user_team_assignments (
    user_id UUID REFERENCES public.user_profile(id) ON DELETE CASCADE,

    team_id UUID NOT NULL REFERENCES public.teams(id) ON DELETE CASCADE,

    -- The localized role for this specific team ONLY
    role_id UUID REFERENCES public.roles(id) ON DELETE CASCADE,

    assigned_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP NOT NULL,
    PRIMARY KEY (user_id, team_id)
);

CREATE INDEX idx_user_team_assignments_team ON public.user_team_assignments (team_id);
CREATE INDEX idx_user_team_assignments_role ON public.user_team_assignments (role_id);

-- ==========================================
-- RLS (enabled, no policies — access via service role, matching old tables)
-- ==========================================
ALTER TABLE public.permission_slugs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.permission_slug_hierarchy ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.roles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.role_permissions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.user_team_assignments ENABLE ROW LEVEL SECURITY;

COMMIT;
