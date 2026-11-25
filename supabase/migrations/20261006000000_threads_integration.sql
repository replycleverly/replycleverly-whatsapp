-- Threads — a chat-category card on Settings → Integrations, connected through
-- Nango OAuth (Nango provider `threads`, the Meta app's Threads App ID/secret).
--
-- Scope of this card today: the connect flow only. A business signs in with
-- Threads, picks the account, and the access token is mirrored into Vault
-- (lib/channels/threads-oauth.ts). Threads has no DMs, only public replies and
-- mentions, and the chat worker does not handle those yet, so a connected
-- account does not receive or answer anything until that lands.
--
-- connect_spec carries the credential fields parseConnectSpec
-- (lib/integrations/catalog.ts) needs to build a spec at all; they describe a
-- manual connection should the row ever be switched back.
--
-- Deploy ordering: land AFTER the dashboard code that derives a Threads account
-- from the Nango grant (a 'nango' row with no Threads target derivation would
-- fail every connect). The Nango integration keyed `threads` must exist first.
--
-- Idempotent and non-clobbering: ON CONFLICT DO NOTHING, so a re-run never
-- overwrites a row an operator has since edited.
INSERT INTO public.integration_providers (
  id, key, category, name, description, plan_permission_key, channel_key,
  connect_spec, availability, sort_order, is_enabled, auth_mode, auth_config
) VALUES (
  public.uuid_generate_v7(),
  'threads',
  'chat',
  'Threads',
  'Manage replies and mentions on Threads.',
  'enabled_channels',
  'threads',
  jsonb_build_object(
    'fields', jsonb_build_array(
      jsonb_build_object(
        'key', 'accessToken',
        'label', 'Access token',
        'secret', true,
        'required', true,
        'placeholder', 'Threads user access token'
      )
    ),
    'externalIdLabel', 'Threads user ID',
    'externalIdPlaceholder', 'e.g. 17841400000000000',
    'externalIdHint', 'The numeric Threads user id of the account.'
  ),
  'available',
  25,
  true,
  'nango',
  jsonb_build_object(
    'providerConfigKey', 'threads',
    'buttonLabel', 'Connect with Threads',
    'targetNoun', 'Threads account'
  )
)
ON CONFLICT (key) DO NOTHING;
