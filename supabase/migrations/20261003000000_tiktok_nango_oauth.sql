-- TikTok — connect through Nango OAuth instead of pasted tokens.
--
-- TikTok business-account access tokens live 24 hours (refresh token: 1 year),
-- so the old manual form (tenant pastes an access token + their own app's
-- client secret) stopped working the day after it was filled in, and required
-- every tenant to hold their own partner-approved TikTok app. The channel now
-- runs on ONE platform TikTok app: each business authorizes it through Nango's
-- `tiktok-accounts` provider, the dashboard mirrors the token into Vault
-- (lib/channels/tiktok-oauth.ts), and /api/cron/refresh-channel-tokens
-- re-mirrors it every few hours because Nango sends no webhook on a successful
-- refresh. Inbound webhooks for these rows verify with the platform app's secret,
-- entered once in Nango and copied into Vault as `channel_app_tiktok`
-- (lib/channels/platform-app-secrets.ts) — no worker env var.
--
-- The card is parked at 'coming_soon': the Business Messaging API is
-- partner-gated, and the platform TikTok app + its Nango integration (key
-- `tiktok`) must exist before a business can connect. Flip it to 'available'
-- once a test business account has connected and exchanged messages.
--
-- connect_spec is left as is: parseConnectSpec (lib/integrations/catalog.ts)
-- needs its credential fields to build a spec at all, and they still describe a
-- manual connection should the row ever be switched back.
--
-- Deploy ordering: land AFTER the dashboard + worker changes that ship with it
-- (a 'nango' row with no TikTok target derivation would fail every connect).
-- Guarded on auth_mode = 'manual' so a re-run never re-parks a card an operator
-- has since made available.
update public.integration_providers
set auth_mode = 'nango',
    auth_config = jsonb_build_object(
      'providerConfigKey', 'tiktok',
      'buttonLabel', 'Connect with TikTok',
      'targetNoun', 'TikTok business account'
    ),
    availability = 'coming_soon',
    updated_at = now()
where key = 'tiktok'
  and auth_mode = 'manual';
