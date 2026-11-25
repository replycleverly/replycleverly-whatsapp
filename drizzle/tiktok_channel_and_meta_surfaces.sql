-- ReplyCleverly — enable the TikTok inbox channel and reflect the new Meta
-- surfaces (comments, story mentions/replies) in the integration catalog.
-- Pairs with the worker changes in workers/rc-widget-websocket
-- (utils/channel-providers.ts, utils/channel-signature.ts) and
-- lib/integrations/catalog.ts.
UPDATE public.integration_providers
SET channel_key = 'tiktok',
    availability = 'available',
    description = 'Reply to TikTok direct messages.',
    connect_spec = '{
      "fields": [
        {"key": "accessToken", "label": "Access token", "secret": true, "required": true, "placeholder": "Business API access token"},
        {"key": "clientSecret", "label": "Client secret", "secret": true, "required": true, "placeholder": "App client secret (verifies webhooks)"},
        {"key": "businessId", "label": "Business ID", "secret": false, "required": false, "placeholder": "Defaults to the account open ID"}
      ],
      "externalIdHint": "The authorized TikTok business account''s open ID (user_openid from the OAuth grant).",
      "externalIdLabel": "Business account open ID",
      "externalIdPlaceholder": "e.g. 74230000000000000"
    }'::jsonb
WHERE key = 'tiktok';

UPDATE public.integration_providers
SET description = 'Manage Instagram DMs, comments, and story mentions.'
WHERE key = 'instagram';

UPDATE public.integration_providers
SET description = 'Respond to Messenger conversations and Page comments.'
WHERE key = 'facebook';
