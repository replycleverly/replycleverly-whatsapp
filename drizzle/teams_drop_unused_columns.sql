-- Drop teams columns with no remaining code paths:
--
--   chatwoot_account_id / chatwoot_bot_id / chatwoot_token / instance_url —
--     leftovers from the pre-proprietary-widget Chatwoot era. The only reader
--     (lib/chatwoot/* via lib/messaging-provider/agent-bots.ts) was dead code
--     with no importers and is deleted alongside this migration.
--   max_team_notice_count — never read; no code enforced the limit.
--   subscription_id — never read; billing lives on organizations /
--     organization_subscriptions, not on teams.
--
-- teams.business_sub_industry stays — read by the answer engine and the
-- live-token route.

ALTER TABLE public.teams DROP COLUMN IF EXISTS chatwoot_account_id;
ALTER TABLE public.teams DROP COLUMN IF EXISTS chatwoot_bot_id;
ALTER TABLE public.teams DROP COLUMN IF EXISTS chatwoot_token;
ALTER TABLE public.teams DROP COLUMN IF EXISTS instance_url;
ALTER TABLE public.teams DROP COLUMN IF EXISTS max_team_notice_count;
ALTER TABLE public.teams DROP COLUMN IF EXISTS subscription_id;
