-- Add LinkedIn to the integration catalog as a chat channel that connects via
-- Nango-hosted OAuth. Mirrors the Instagram / Facebook rows added by
-- integration_providers_catalog.sql + integration_providers_auth_mode.sql:
-- one card with channel_key = 'linkedin', a manual-fallback connect_spec, and
-- auth_mode = 'nango' so the connect dialog offers "Connect with LinkedIn".
--
-- providerConfigKey ('linkedin') is the Nango integration key; it is SERVER-ONLY
-- (read in lib/channels/nango.ts, never sent to the client) and env
-- NANGO_PROVIDER_CONFIG_LINKEDIN still overrides it. Run this after
-- integration_providers_catalog.sql and integration_providers_auth_mode.sql
-- (it depends on the table, the auth_mode/auth_config columns, and the
-- auth_mode CHECK constraint). Idempotent — safe to re-run.

INSERT INTO public.integration_providers
  (key, category, name, description, plan_permission_key, channel_key, connect_spec, availability, auth_mode, auth_config, sort_order)
VALUES
  ('linkedin', 'chat', 'LinkedIn', 'Reply to LinkedIn messages.', 'enabled_channels', 'linkedin',
   '{
      "externalIdLabel": "Organization URN / ID",
      "externalIdPlaceholder": "e.g. urn:li:organization:12345678",
      "externalIdHint": "The LinkedIn organization (or member) URN whose messages route here.",
      "fields": [
        {"key": "accessToken", "label": "Access token", "placeholder": "LinkedIn OAuth access token", "required": true, "secret": true}
      ]
    }'::jsonb,
   'available', 'nango',
   '{
      "providerConfigKey": "linkedin",
      "buttonLabel": "Connect with LinkedIn",
      "targetNoun": "LinkedIn account"
    }'::jsonb,
   90)
ON CONFLICT (key) DO NOTHING;
