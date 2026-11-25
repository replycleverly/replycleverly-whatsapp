-- teams.channels_enabled — master kill switch for every customer-facing
-- communication channel of a business.
--
-- Distinct from teams.is_active / teams.status (the account-level lifecycle
-- flags) and from channel_connections.is_active (per-channel connect state).
-- This is the one toggle the tenant flips in Settings → Profile → Business
-- overview → "Channels" to take the business off the air everywhere at once:
--
--   * web widget  — workers/rc-widget-websocket/utils/supabase.ts
--                   getChatbotScriptByToken() stops resolving the token, so
--                   /widget-config serves is_widget_enabled: false.
--   * WhatsApp, Instagram, Messenger, and every other provider channel —
--                   workers/rc-widget-websocket/utils/channel-connections.ts
--                   stops resolving channel_connections rows, which kills both
--                   inbound webhook intake and outbound sends.
--
-- Defaults to true so every existing business keeps communicating.

ALTER TABLE "public"."teams"
  ADD COLUMN IF NOT EXISTS "channels_enabled" boolean DEFAULT true NOT NULL;

COMMENT ON COLUMN "public"."teams"."channels_enabled" IS
  'Master switch for all customer-facing communication channels (web widget, WhatsApp, Instagram, Messenger, …). When false the widget is not served and no channel_connections row for the team resolves, so nothing is shown to or received from end users. Separate from is_active/status (account lifecycle) and channel_connections.is_active (per-channel connect state).';
