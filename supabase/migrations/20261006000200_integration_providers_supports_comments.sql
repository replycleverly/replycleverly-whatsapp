-- integration_providers.supports_comments — whether a chat channel has public
-- comments the AI can be switched on for.
--
-- The Deployment step shows an "AI replies to comments" toggle on exactly the
-- cards where this is true, and the server refuses to switch it on anywhere else
-- (lib/ai-agent/runtime-mutations.ts). It used to be a hardcoded list in the
-- dashboard; a column lets an operator turn it on for a new channel without a
-- deploy. The chat worker must also be able to ingest that channel's comments
-- (workers/rc-widget-websocket/utils/channel-providers.ts), so adding a channel
-- here is not enough on its own.
--
-- Deploy ordering: land BEFORE the dashboard that reads the column. Idempotent;
-- the seed only sets the three channels that have comment ingestion today, and
-- never clears a value an operator has since changed.
ALTER TABLE public.integration_providers
  ADD COLUMN IF NOT EXISTS supports_comments boolean NOT NULL DEFAULT false;

COMMENT ON COLUMN public.integration_providers.supports_comments IS
  'True when the channel has public comments the AI can answer. Drives the "AI replies to comments" toggle in AI Agent → Deployment (agent_runtime_config.commentAiChannels).';

UPDATE public.integration_providers
SET supports_comments = true
WHERE category = 'chat'
  AND channel_key IN ('instagram', 'facebook', 'tiktok')
  AND supports_comments = false;
