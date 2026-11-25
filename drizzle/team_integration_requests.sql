-- Team-level integration requests + a team-scoped partition of the integration
-- catalog.
--
-- The global catalog (integration_providers rows with team_id IS NULL) is a
-- locked, curated list every team sees and needs no approval. Anything a tenant
-- wants OUTSIDE that list is a request in team_integration_requests; on approval
-- a reviewer mints a TEAM-PRIVATE integration_providers row (team_id set) that
-- only that team sees.
--
-- Key policy (mirrored in lib/integrations/team-integration-key.ts):
--   * shape: ^[a-z][a-z0-9_]{1,95}$
--   * global rows may NOT start with the reserved "t_" prefix
--   * team-private rows are ALWAYS "t_<32hex-of-team-id>_<slug>"
-- Embedding the team id keeps the existing UNIQUE(key) sufficient for both
-- global and cross-team uniqueness, and the reserved prefix makes a private key
-- incapable of shadowing a global one. Idempotent.

-- 1. Team-scoped partition column on the catalog. NULL = global entry.
ALTER TABLE public.integration_providers
  ADD COLUMN IF NOT EXISTS team_id uuid
    REFERENCES public.teams(id) ON DELETE CASCADE;

CREATE INDEX IF NOT EXISTS idx_integration_providers_team
  ON public.integration_providers (team_id);

COMMENT ON COLUMN public.integration_providers.team_id IS
  'Owning team for a team-private catalog entry, or NULL for a global entry. '
  'Team-private rows are minted on approval of a team_integration_requests row.';

-- 2. Key-policy CHECKs (added guarded so re-runs are no-ops).
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'integration_providers_key_shape'
      AND conrelid = 'public.integration_providers'::regclass
  ) THEN
    ALTER TABLE public.integration_providers
      ADD CONSTRAINT integration_providers_key_shape
      CHECK (key ~ '^[a-z][a-z0-9_]{1,95}$');
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'integration_providers_global_key_not_team_scoped'
      AND conrelid = 'public.integration_providers'::regclass
  ) THEN
    ALTER TABLE public.integration_providers
      ADD CONSTRAINT integration_providers_global_key_not_team_scoped
      CHECK (team_id IS NOT NULL OR key NOT LIKE 't\_%');
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'integration_providers_team_key_prefixed'
      AND conrelid = 'public.integration_providers'::regclass
  ) THEN
    ALTER TABLE public.integration_providers
      ADD CONSTRAINT integration_providers_team_key_prefixed
      CHECK (team_id IS NULL OR key LIKE 't\_%');
  END IF;
END$$;

-- 3. The request inbox. Free-text until approved; provider_id backfilled when
--    the reviewer builds the team-private catalog entry.
CREATE TABLE IF NOT EXISTS public.team_integration_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  team_id uuid NOT NULL REFERENCES public.teams(id) ON DELETE CASCADE,
  name text NOT NULL,                       -- requested integration, free text
  website_url text,                         -- vendor site / API docs
  use_case text,                            -- why they want it
  status text NOT NULL DEFAULT 'pending',   -- pending | approved | rejected
  requested_by uuid,
  reviewed_by uuid,
  reviewed_at timestamptz,
  provider_id uuid REFERENCES public.integration_providers(id) ON DELETE SET NULL,
  reject_reason text,
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz,
  CONSTRAINT team_integration_requests_status
    CHECK (status IN ('pending', 'approved', 'rejected'))
);

CREATE INDEX IF NOT EXISTS idx_team_integration_requests_team
  ON public.team_integration_requests (team_id);
CREATE INDEX IF NOT EXISTS idx_team_integration_requests_org
  ON public.team_integration_requests (org_id);
CREATE INDEX IF NOT EXISTS idx_team_integration_requests_status
  ON public.team_integration_requests (status);

-- At most one OPEN request per team for the same integration name.
CREATE UNIQUE INDEX IF NOT EXISTS uq_team_integration_requests_open
  ON public.team_integration_requests (team_id, lower(name))
  WHERE status = 'pending';

COMMENT ON TABLE public.team_integration_requests IS
  'Tenant requests for integrations outside the global catalog. Reviewed, then '
  'approval mints a team-private integration_providers row (provider_id).';
