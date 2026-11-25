-- Data-driven integration catalog for Settings → Integrations. One row per
-- provider card, replacing the hardcoded lists in
-- components/dashboard/integrations/integrations-page-content.tsx. Chat
-- channels carry channel_key (channel_connections.channel / webhook route
-- segment) and connect_spec (the connect dialog's credential fields, mirroring
-- lib/channels/catalog.ts). Seeds use ON CONFLICT (key) DO NOTHING so admin
-- edits in Supabase are never clobbered by re-runs. Idempotent.
--
-- auth_mode / auth_config (how a channel connects: manual, Nango OAuth,
-- Dualhook, …) default to 'manual' here and are set per provider by
-- integration_providers_auth_mode.sql — run that after this file. Keeping the
-- values in one place stops the two files from disagreeing.

CREATE TABLE IF NOT EXISTS public.integration_providers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  key text NOT NULL UNIQUE,
  category text NOT NULL,                      -- chat | voice | payment | …
  name text NOT NULL,
  description text NOT NULL,
  plan_permission_key text,                    -- plan_permissions.permission_code (or legacy PlanFeatures key)
  channel_key text,                            -- channel_connections.channel
  connect_spec jsonb,                          -- connect dialog field spec
  availability text NOT NULL DEFAULT 'available', -- available | unavailable | coming_soon (see integration_providers_availability_check.sql)
  auth_mode text NOT NULL DEFAULT 'manual',    -- manual | nango | dualhook | meta_embedded
  auth_config jsonb NOT NULL DEFAULT '{}'::jsonb, -- providerConfigKey (server-only) + OAuth dialog copy
  sort_order integer NOT NULL DEFAULT 0,
  is_enabled boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz
);

CREATE INDEX IF NOT EXISTS idx_integration_providers_category
  ON public.integration_providers (category);

COMMENT ON TABLE public.integration_providers IS
  'Catalog of integration cards shown on Settings → Integrations. Read by '
  'lib/integrations/catalog.ts (static fallback when empty).';

INSERT INTO public.integration_providers
  (key, category, name, description, plan_permission_key, channel_key, connect_spec, availability, sort_order)
VALUES
  ('whatsapp', 'chat', 'WhatsApp', 'Reply to WhatsApp Business conversations.', 'enabled_channels', 'whatsapp',
   '{
      "externalIdLabel": "Phone number ID",
      "externalIdPlaceholder": "e.g. 106540352242922",
      "externalIdHint": "The WhatsApp Cloud API phone-number ID inbound webhooks are addressed to.",
      "fields": [
        {"key": "accessToken", "label": "Access token", "placeholder": "Meta system-user access token", "required": true, "secret": true},
        {"key": "graphVersion", "label": "Graph API version (optional)", "placeholder": "v21.0", "required": false},
        {"key": "appSecret", "label": "App secret (recommended)", "placeholder": "Meta App Secret — verifies webhook signatures", "required": false, "secret": true},
        {"key": "verifyToken", "label": "Webhook verify token (recommended)", "placeholder": "Same token you enter in Meta webhook setup", "required": false, "secret": true}
      ]
    }'::jsonb,
   'available', 10),
  ('instagram', 'chat', 'Instagram', 'Manage Instagram DMs and comments.', 'enabled_channels', 'instagram',
   '{
      "externalIdLabel": "Instagram account / page ID",
      "externalIdPlaceholder": "e.g. 17841400000000000",
      "externalIdHint": "The IG professional account (or linked page) ID that receives DMs.",
      "fields": [
        {"key": "pageAccessToken", "label": "Page access token", "placeholder": "Meta page access token", "required": true, "secret": true},
        {"key": "appSecret", "label": "App secret (recommended)", "placeholder": "Meta App Secret — verifies webhook signatures", "required": false, "secret": true},
        {"key": "verifyToken", "label": "Webhook verify token (recommended)", "placeholder": "Same token you enter in Meta webhook setup", "required": false, "secret": true}
      ]
    }'::jsonb,
   'available', 20),
  ('facebook', 'chat', 'Facebook Messenger', 'Respond to Messenger conversations.', 'enabled_channels', 'facebook',
   '{
      "externalIdLabel": "Facebook Page ID",
      "externalIdPlaceholder": "e.g. 104297561234567",
      "externalIdHint": "The page whose Messenger conversations route here.",
      "fields": [
        {"key": "pageAccessToken", "label": "Page access token", "placeholder": "Meta page access token", "required": true, "secret": true},
        {"key": "appSecret", "label": "App secret (recommended)", "placeholder": "Meta App Secret — verifies webhook signatures", "required": false, "secret": true},
        {"key": "verifyToken", "label": "Webhook verify token (recommended)", "placeholder": "Same token you enter in Meta webhook setup", "required": false, "secret": true}
      ]
    }'::jsonb,
   'available', 30),
  ('telegram', 'chat', 'Telegram', 'Connect a Telegram bot for chats.', 'enabled_channels', 'telegram',
   '{
      "externalIdLabel": "Bot ID",
      "externalIdPlaceholder": "e.g. 7123456789",
      "externalIdHint": "The numeric bot id (the part of the bot token before the colon).",
      "fields": [
        {"key": "botToken", "label": "Bot token", "placeholder": "123456:ABC-DEF…", "required": true, "secret": true}
      ]
    }'::jsonb,
   'available', 40),
  ('line', 'chat', 'LINE', 'Reply to LINE Official Account messages.', 'enabled_channels', 'line',
   '{
      "externalIdLabel": "Channel ID",
      "externalIdPlaceholder": "e.g. 1656008923",
      "externalIdHint": "The LINE Official Account channel ID.",
      "fields": [
        {"key": "channelAccessToken", "label": "Channel access token", "placeholder": "Long-lived channel access token", "required": true, "secret": true}
      ]
    }'::jsonb,
   'available', 50),
  ('twitter', 'chat', 'Twitter / X', 'Handle DMs and mentions on X.', 'enabled_channels', 'twitter',
   '{
      "externalIdLabel": "Account ID",
      "externalIdPlaceholder": "e.g. 2244994945",
      "externalIdHint": "The numeric X account id that receives DMs.",
      "fields": [
        {"key": "bearerToken", "label": "Bearer token", "placeholder": "OAuth2 token with dm.write scope", "required": true, "secret": true}
      ]
    }'::jsonb,
   'available', 60),
  ('sms', 'chat', 'SMS (Twilio)', 'Two-way SMS messaging via Twilio.', 'enabled_channels', 'sms',
   '{
      "externalIdLabel": "Twilio phone number",
      "externalIdPlaceholder": "+15551234567",
      "externalIdHint": "The E.164 number customers text — Twilio''s \"To\" on inbound webhooks.",
      "fields": [
        {"key": "accountSid", "label": "Account SID", "placeholder": "ACxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx", "required": true},
        {"key": "authToken", "label": "Auth token", "placeholder": "Twilio auth token", "required": true, "secret": true},
        {"key": "messagingServiceSid", "label": "Messaging service SID (optional)", "placeholder": "MGxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx", "required": false}
      ]
    }'::jsonb,
   'available', 70),
  ('tiktok', 'chat', 'TikTok', 'Direct messaging integration.', 'enabled_channels', NULL, NULL, 'unavailable', 80),
  ('twilio_voice', 'voice', 'Twilio', 'Voice calling via Twilio.', 'ai_voice_enabled', NULL, NULL, 'coming_soon', 110),
  ('telnyx', 'voice', 'Telnyx', 'Voice calling via Telnyx.', 'ai_voice_enabled', NULL, NULL, 'coming_soon', 120),
  ('exotel', 'voice', 'Exotel', 'Voice calling via Exotel.', 'ai_voice_enabled', NULL, NULL, 'coming_soon', 130),
  ('sip', 'voice', 'SIP (FreePBX)', 'Connect a SIP / FreePBX trunk.', 'ai_voice_enabled', NULL, NULL, 'coming_soon', 140),
  ('payment_gateway', 'payment', 'Payment gateway', 'Collect payments inside conversations.', 'online_payments_enabled', NULL, NULL, 'coming_soon', 210)
ON CONFLICT (key) DO NOTHING;
