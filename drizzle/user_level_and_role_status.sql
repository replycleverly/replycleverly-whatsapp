-- RBAC v2: identity and authorization are separated.
--
--  - user_profile.user_level ('ORG' | 'TEAM', reusing the existing role_scope
--    enum) explicitly declares the account kind; it is no longer inferred
--    from global_role_id's null-ness.
--  - global_role_id stays purely a permission source, and a CHECK guarantees
--    only ORG-level users can carry one.
--  - user_role_status replaces user_org_roles: ONE view reporting every role
--    a user holds regardless of level — their global ORG role (source
--    'GLOBAL') and each team-assignment role (source 'TEAM') — with an
--    is_valid flag (correct scope, active, not deleted, own-org or system).
--    Permission loading only trusts rows where is_valid.

ALTER TABLE public.user_profile
  ADD COLUMN user_level public.role_scope NOT NULL DEFAULT 'TEAM';

-- Backfill: everyone holding a global role today is an org-level user.
UPDATE public.user_profile
SET user_level = 'ORG'
WHERE global_role_id IS NOT NULL;

-- The invalid combination (team-level user with a global role) becomes
-- impossible instead of merely ignored.
ALTER TABLE public.user_profile
  ADD CONSTRAINT user_profile_global_role_org_only
  CHECK (global_role_id IS NULL OR user_level = 'ORG');

DROP VIEW public.user_org_roles;

CREATE VIEW public.user_role_status AS
SELECT
  up.id          AS user_id,
  up.org_id      AS org_id,
  up.user_level  AS user_level,
  'GLOBAL'::text AS source,
  NULL::uuid     AS team_id,
  r.id           AS role_id,
  r.name         AS role_name,
  r.scope        AS role_scope,
  r.is_system    AS role_is_system,
  r.is_active    AS role_is_active,
  r.is_deleted   AS role_is_deleted,
  (
    r.scope = 'ORG'
    AND r.is_active
    AND NOT r.is_deleted
    AND (r.org_id = up.org_id OR r.is_system)
    AND up.user_level = 'ORG'
  )              AS is_valid
FROM public.user_profile up
JOIN public.roles r ON r.id = up.global_role_id

UNION ALL

SELECT
  up.id          AS user_id,
  up.org_id      AS org_id,
  up.user_level  AS user_level,
  'TEAM'::text   AS source,
  uta.team_id    AS team_id,
  r.id           AS role_id,
  r.name         AS role_name,
  r.scope        AS role_scope,
  r.is_system    AS role_is_system,
  r.is_active    AS role_is_active,
  r.is_deleted   AS role_is_deleted,
  (
    r.scope = 'TEAM'
    AND r.is_active
    AND NOT r.is_deleted
    AND (r.org_id = up.org_id OR r.is_system)
  )              AS is_valid
FROM public.user_team_assignments uta
JOIN public.user_profile up ON up.id = uta.user_id
JOIN public.roles r ON r.id = uta.role_id;
