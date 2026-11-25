-- RBAC v2 follow-up: org-scoped role assignment lives on the user profile.
-- user_team_assignments covers TEAM-scoped roles; global_role_id holds the
-- user's ORG-scoped role (NULL = none).

ALTER TABLE public.user_profile
  ADD COLUMN global_role_id UUID DEFAULT NULL
    REFERENCES public.roles(id) ON DELETE SET NULL;

CREATE INDEX idx_user_profile_global_role
  ON public.user_profile (global_role_id)
  WHERE global_role_id IS NOT NULL;
