-- ReplyCleverly — whitelabel moves from per-business to org-level. Scale and
-- Enterprise now include it by default (whitelabel_enabled plan permission,
-- see plan_permissions_whitelabel.sql); it stays a $25/mo self-serve add-on
-- below Scale. See lib/plans/whitelabel.ts and app/api/stripe/webhook.
--
-- Confirmed zero rows affected at migration time (teams.branding_removed
-- was already broken — see the plan_permissions_whitelabel.sql sibling
-- migration's context — and organization_subscriptions.team_id had just been
-- added this session, never populated in production).
ALTER TABLE public.organizations
  ADD COLUMN IF NOT EXISTS stripe_whitelabel_subscription_id text;

ALTER TABLE public.organization_subscriptions
  DROP COLUMN IF EXISTS team_id;

ALTER TABLE public.teams
  DROP COLUMN IF EXISTS branding_removed;
