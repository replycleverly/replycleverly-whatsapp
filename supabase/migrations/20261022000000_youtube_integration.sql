-- YouTube — a chat-category card on Settings → Integrations, connected through
-- Nango OAuth (Nango provider `youtube`, Google OAuth client with the scope
-- https://www.googleapis.com/auth/youtube.force-ssl and offline access).
--
-- Scope of this card today: the connect flow only. A business signs in with
-- Google, picks the YouTube channel, and the access token is mirrored into Vault
-- (lib/channels/youtube-oauth.ts). YouTube has no DMs and no comment webhooks,
-- and the chat worker does not poll comments yet, so a connected channel does
-- not receive or answer anything until that lands. The card therefore stays
-- 'coming_soon'; flip it to 'available' once a test channel has connected, and
-- set supports_comments only when the worker can ingest YouTube comments
-- (workers/rc-widget-websocket/utils/channel-providers.ts).
--
-- The row may already exist (created by hand in the dashboard), so this fills in
-- the OAuth descriptor and connect_spec without touching availability, sort
-- order or any other operator-edited field. connect_spec carries the credential
-- fields parseConnectSpec (lib/integrations/catalog.ts) needs to build a spec at
-- all; they describe a manual connection should the row ever be switched back.
--
-- Deploy ordering: land AFTER the dashboard code that derives a YouTube channel
-- from the Nango grant. The Nango integration keyed `youtube` must exist first.
-- Idempotent: a re-run never overwrites a value an operator has since set.
INSERT INTO public.integration_providers (
  id, key, category, name, description, plan_permission_key, channel_key,
  connect_spec, availability, sort_order, is_enabled, auth_mode, auth_config
) VALUES (
  public.uuid_generate_v7(),
  'youtube',
  'chat',
  'YouTube',
  'Reply to YouTube comments. Coming soon.',
  'enabled_channels',
  'youtube',
  jsonb_build_object(
    'fields', jsonb_build_array(
      jsonb_build_object(
        'key', 'accessToken',
        'label', 'Access token',
        'secret', true,
        'required', true,
        'placeholder', 'Google OAuth access token (youtube.force-ssl)'
      )
    ),
    'externalIdLabel', 'Channel ID',
    'externalIdPlaceholder', 'e.g. UC_x5XG1OV2P6uZZ5FSM9Ttw',
    'externalIdHint', 'The YouTube channel id (starts with UC).'
  ),
  'coming_soon',
  45,
  true,
  'nango',
  jsonb_build_object(
    'providerConfigKey', 'youtube',
    'buttonLabel', 'Connect with YouTube',
    'targetNoun', 'YouTube channel'
  )
)
ON CONFLICT (key) DO UPDATE
SET auth_mode = 'nango',
    auth_config = EXCLUDED.auth_config,
    connect_spec = COALESCE(public.integration_providers.connect_spec, EXCLUDED.connect_spec),
    updated_at = now()
WHERE public.integration_providers.auth_config = '{}'::jsonb;
