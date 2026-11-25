-- Instagram — tell businesses what their account needs before they connect.
--
-- Instagram now connects through Instagram Login (lib/channels/instagram-oauth.ts):
-- any Instagram PROFESSIONAL account (Business or Creator) can connect, with or
-- without a Facebook Page. Personal accounts can't — Meta offers them no
-- messaging API — and DMs only reach us once the account allows connected
-- tools to access its messages. The OAuth connect dialog now renders the
-- catalog row's connect_spec.setupGuide (it already did for manual forms), so
-- this adds that checklist to the `instagram` row.
--
-- The Nango integration keyed `instagram` must use Nango's Instagram provider
-- with the Instagram App ID / secret (Meta app → Instagram → API setup with
-- Instagram login) and the scopes instagram_business_basic,
-- instagram_business_manage_messages, instagram_business_manage_comments.
-- That is configuration in Nango, not in this database.
--
-- Deploy ordering: any. Older dashboard code ignores setupGuide in the OAuth
-- dialog.
--
-- Idempotent and non-clobbering: only adds the guide when the row has none, so
-- copy an operator has since edited is kept.

UPDATE public.integration_providers
SET connect_spec = jsonb_set(
      connect_spec,
      '{setupGuide}',
      jsonb_build_object(
        'title', 'Before you connect',
        'steps', jsonb_build_array(
          'Use an Instagram professional account. In Instagram: Settings → Account type and tools → Switch to professional account → Business.',
          'Allow message access. In Instagram: Settings → Messages and story replies → Message controls → Connected tools → turn on "Allow access to messages".',
          'Then press Connect and sign in with that Instagram account. No Facebook Page is needed.'
        )
      )
    ),
    updated_at = now()
WHERE key = 'instagram'
  AND connect_spec IS NOT NULL
  AND NOT (connect_spec ? 'setupGuide');
