-- Review platforms as data-driven catalog rows (category = 'review'),
-- replacing the hardcoded REVIEW_CHANNELS list in
-- components/customer-reviews/constants.ts (kept only as a static fallback
-- when this table is missing or empty). connect_spec carries the review-
-- specific presentation: the review_sources.source enum value, dialog labels,
-- access tier, action copy, and credential fields (tokens go to Vault).
-- plan_permission_key gates each card by plan (plan_permissions code);
-- is_enabled hides a platform entirely.
-- ON CONFLICT (key) DO NOTHING so admin edits are never clobbered. Idempotent.

INSERT INTO public.integration_providers
  (key, category, name, description, plan_permission_key, channel_key, connect_spec, availability, sort_order)
VALUES
  ('review_google', 'review', 'Google Business Profile',
   'Read and reply to Google Maps reviews via the Business Profile API.',
   'review_google_enabled', NULL,
   '{
      "source": "GOOGLE",
      "refLabel": "Google Place ID",
      "refPlaceholder": "e.g. ChIJN1t_tDeuEmsRUsoyG83frY4",
      "access": "connect",
      "actionLabel": "Connect",
      "actionIcon": "ti-plug-connected"
    }'::jsonb,
   'available', 310),
  ('review_trustpilot', 'review', 'Trustpilot',
   'Full read + respond API. Connect your Trustpilot business account.',
   'review_trustpilot_enabled', NULL,
   '{
      "source": "TRUSTPILOT",
      "refLabel": "Trustpilot business URL or ID",
      "refPlaceholder": "e.g. www.trustpilot.com/review/yourbrand.com",
      "access": "connect",
      "actionLabel": "Connect",
      "actionIcon": "ti-plug-connected",
      "credentialFields": [
        {"key": "apiKey", "label": "API key", "placeholder": "Trustpilot API key", "required": false, "secret": true},
        {"key": "apiSecret", "label": "API secret", "placeholder": "Trustpilot API secret", "required": false, "secret": true}
      ]
    }'::jsonb,
   'available', 320),
  ('review_tripadvisor', 'review', 'TripAdvisor',
   'Sync the latest reviews via the Tripadvisor Content API (5,000 free calls/month, then pay-as-you-grow). Replies save here to post in the Management Center.',
   'review_tripadvisor_enabled', NULL,
   '{
      "source": "TRIPADVISOR",
      "refLabel": "TripAdvisor location ID or URL",
      "refPlaceholder": "e.g. 12345678",
      "access": "connect",
      "staticBadge": {"label": "Content API", "icon": "ti-coin"},
      "actionLabel": "Connect",
      "actionIcon": "ti-plug-connected",
      "credentialFields": [
        {"key": "apiKey", "label": "Content API key", "placeholder": "Tripadvisor Content API key", "required": false, "secret": true}
      ]
    }'::jsonb,
   'available', 330),
  ('review_booking', 'review', 'Booking.com',
   'Read guest reviews and post property responses via the Connectivity API.',
   'review_booking_enabled', NULL,
   '{
      "source": "BOOKING",
      "refLabel": "Booking.com property (hotel) ID",
      "refPlaceholder": "e.g. 1234567",
      "access": "connect",
      "actionLabel": "Connect",
      "actionIcon": "ti-plug-connected",
      "credentialFields": [
        {"key": "username", "label": "Machine account username", "placeholder": "Connectivity machine account username", "required": false, "secret": false},
        {"key": "password", "label": "Machine account password", "placeholder": "Connectivity machine account password", "required": false, "secret": true}
      ]
    }'::jsonb,
   'available', 340),
  ('review_yelp', 'review', 'Yelp',
   'Sync review excerpts via the Yelp Fusion API (paid Yelp plan, usage-billed). Live replies need Yelp partner access; otherwise replies save here to post manually.',
   'review_yelp_enabled', NULL,
   '{
      "source": "YELP",
      "refLabel": "Yelp business ID or URL",
      "refPlaceholder": "e.g. your-business-name-city",
      "access": "connect",
      "staticBadge": {"label": "Paid Yelp API", "icon": "ti-coin"},
      "actionLabel": "Connect",
      "actionIcon": "ti-plug-connected",
      "credentialFields": [
        {"key": "apiKey", "label": "Fusion API key", "placeholder": "Yelp Fusion (Places) API key", "required": false, "secret": true},
        {"key": "businessUserToken", "label": "Partner access token (optional, for replies)", "placeholder": "Respond-to-Reviews business user token", "required": false, "secret": true}
      ]
    }'::jsonb,
   'available', 350),
  ('review_airbnb', 'review', 'Airbnb',
   'No public API. Set templates here and reply manually in Airbnb. Reviews won''t appear in Review Inbox.',
   'review_airbnb_enabled', NULL,
   '{
      "source": "AIRBNB",
      "refLabel": "Airbnb listing ID or URL",
      "refPlaceholder": "e.g. 12345678",
      "access": "manual",
      "staticBadge": {"label": "Manual only", "icon": "ti-pencil"},
      "actionLabel": "Set Up Templates",
      "actionIcon": "ti-template",
      "actionSecondary": true
    }'::jsonb,
   'available', 360),
  ('review_custom', 'review', 'Custom API Integration',
   'Connect any review platform using a custom webhook or REST API endpoint.',
   'review_custom_api_enabled', NULL,
   '{
      "source": "CUSTOM",
      "refLabel": "Endpoint URL or reference",
      "refPlaceholder": "e.g. https://api.yourplatform.com/reviews",
      "access": "custom",
      "actionLabel": "Add Custom Channel",
      "actionIcon": "ti-plus",
      "credentialFields": [
        {"key": "apiKey", "label": "API key / bearer token", "placeholder": "Credential sent to your endpoint", "required": false, "secret": true},
        {"key": "webhookSecret", "label": "Webhook signing secret", "placeholder": "Used to verify inbound review webhooks", "required": false, "secret": true}
      ]
    }'::jsonb,
   'available', 370)
ON CONFLICT (key) DO NOTHING;
