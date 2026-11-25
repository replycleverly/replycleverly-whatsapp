-- Integration tables: reference organizations(id) from org_id, and add a
-- `metadata` jsonb column holding request audit info (ipAddress, userAgent,
-- location city/country) captured per customer mutation (created / revoked /
-- updated) — never on read paths. Idempotent for existing databases; fresh
-- installs get this via migrations/integrations.sql.

-- Orphaned rows (org deleted or never valid) would make the FK fail; remove
-- them first — they are unreachable through the app anyway.
DELETE FROM public.api_keys k
  WHERE NOT EXISTS (SELECT 1 FROM public.organizations o WHERE o.id = k.org_id);
DELETE FROM public.webhooks w
  WHERE NOT EXISTS (SELECT 1 FROM public.organizations o WHERE o.id = w.org_id);
DELETE FROM public.external_api_connections c
  WHERE NOT EXISTS (SELECT 1 FROM public.organizations o WHERE o.id = c.org_id);

ALTER TABLE public.api_keys
  ADD COLUMN IF NOT EXISTS metadata JSONB NOT NULL DEFAULT '{}'::jsonb;
ALTER TABLE public.webhooks
  ADD COLUMN IF NOT EXISTS metadata JSONB NOT NULL DEFAULT '{}'::jsonb;
ALTER TABLE public.external_api_connections
  ADD COLUMN IF NOT EXISTS metadata JSONB NOT NULL DEFAULT '{}'::jsonb;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'api_keys_org_id_fkey'
  ) THEN
    ALTER TABLE public.api_keys
      ADD CONSTRAINT api_keys_org_id_fkey
      FOREIGN KEY (org_id) REFERENCES public.organizations(id)
      ON DELETE CASCADE;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'webhooks_org_id_fkey'
  ) THEN
    ALTER TABLE public.webhooks
      ADD CONSTRAINT webhooks_org_id_fkey
      FOREIGN KEY (org_id) REFERENCES public.organizations(id)
      ON DELETE CASCADE;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'external_api_connections_org_id_fkey'
  ) THEN
    ALTER TABLE public.external_api_connections
      ADD CONSTRAINT external_api_connections_org_id_fkey
      FOREIGN KEY (org_id) REFERENCES public.organizations(id)
      ON DELETE CASCADE;
  END IF;
END $$;
