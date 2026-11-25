-- Data-driven resource quotas on the organization (plan-driven; raised on
-- request).
--
-- `connection_config` is a { slug: max } map; the value is the max a single
-- team may hold (external_api, webhooks and api_keys are all team-scoped;
-- api_keys counts active, non-revoked keys). Enforced in
-- lib/integrations/api-actions.ts via lib/integrations/limits.ts. Idempotent.

ALTER TABLE public.organizations
  ADD COLUMN IF NOT EXISTS connection_config jsonb NOT NULL
  DEFAULT '{"external_api": 1, "webhooks": 1, "api_keys": 1}'::jsonb;
