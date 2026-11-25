-- WhatsApp — connect by hand with the customer's own Meta credentials.
--
-- GetGabs is no longer usable, and our own Meta Embedded Signup app is still
-- waiting on Meta's approval. Until it lands, a business connects WhatsApp by
-- pasting the credentials from the Meta dashboard (phone number id, system-user
-- access token, app secret, webhook verify token). That path already exists —
-- lib/channels/actions.ts writes a `channel_connections` row with
-- auth_provider = 'manual' and the token into Vault, and the chat worker serves
-- it like any other connection — so this migration only points the catalog row
-- back at it:
--   1. auth_mode 'getgabs' | 'dualhook' -> 'manual'. Reverting is the same
--      UPDATE with 'getgabs'. getgabs_accounts rows are left untouched.
--   2. connect_spec gains an optional-looking-but-required `wabaId` field (the
--      WhatsApp Business Account id). The dashboard uses it to subscribe the
--      account to the Meta app on save — without that subscription Meta
--      delivers no messages — and keeps it on channel_connections.waba_id, the
--      anchor a later manual -> meta_embedded swap relies on.
--   3. connect_spec gains `setupGuide`, the how-to note shown above the form.
--
-- Deploy ordering: land AFTER the dashboard change that reads `wabaId` and
-- `setupGuide` (older code ignores both and would show the form without them).
--
-- Idempotent and non-clobbering: each statement is guarded so a re-run never
-- overwrites a switch or copy an operator has since edited.

UPDATE public.integration_providers
SET auth_mode = 'manual',
    updated_at = now()
WHERE key = 'whatsapp'
  AND auth_mode IN ('getgabs', 'dualhook');

-- Insert wabaId right after accessToken (the order the guide walks through).
UPDATE public.integration_providers
SET connect_spec = jsonb_set(
      connect_spec,
      '{fields}',
      (
        SELECT COALESCE(jsonb_agg(f ORDER BY ord), '[]'::jsonb)
        FROM (
          SELECT f, ord
          FROM jsonb_array_elements(connect_spec->'fields') WITH ORDINALITY AS t(f, ord)
          UNION ALL
          SELECT jsonb_build_object(
                   'key', 'wabaId',
                   'label', 'WhatsApp Business Account ID',
                   'required', true,
                   'placeholder', 'e.g. 102290129340398'
                 ),
                 (
                   SELECT ord + 0.5
                   FROM jsonb_array_elements(connect_spec->'fields') WITH ORDINALITY AS t2(f2, ord)
                   WHERE f2->>'key' = 'accessToken'
                 )
        ) AS merged
      )
    ),
    updated_at = now()
WHERE key = 'whatsapp'
  AND jsonb_typeof(connect_spec->'fields') = 'array'
  AND NOT (connect_spec->'fields') @> '[{"key": "wabaId"}]'::jsonb
  AND EXISTS (
    SELECT 1
    FROM jsonb_array_elements(connect_spec->'fields') AS e(f3)
    WHERE f3->>'key' = 'accessToken'
  );

UPDATE public.integration_providers
SET connect_spec = connect_spec || jsonb_build_object(
      'setupGuide',
      jsonb_build_object(
        'title', 'How to connect a WhatsApp number',
        'steps', jsonb_build_array(
          'If the number belongs to another business, ask them to share their WhatsApp account with your Meta business as a partner first.',
          'In Meta Business Settings, copy the WhatsApp Business Account ID, and (WhatsApp Manager > API setup) the Phone number ID of the number to connect.',
          'Create a system user, give it full control of that WhatsApp account, and generate an access token with the whatsapp_business_messaging and whatsapp_business_management permissions. Choose a token that never expires.',
          'Copy the App secret from your Meta app (App settings > Basic) and make up a Webhook verify token — any string you like.',
          'In your Meta app, open WhatsApp > Configuration, set the callback URL shown above with that same verify token, and subscribe to the messages field.',
          'Save here. We switch on message delivery for the account automatically; if a warning appears, fix what it says and save again.'
        )
      )
    ),
    updated_at = now()
WHERE key = 'whatsapp'
  AND NOT (connect_spec ? 'setupGuide');
