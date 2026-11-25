-- Meta channel connections made by hand (WhatsApp always; Instagram/Facebook
-- when the Nango OAuth path isn't used) run on the TENANT's own Meta app, so
-- their webhook secrets are per-connection Vault credentials — no platform-wide
-- META_APP_SECRET / META_VERIFY_TOKEN can verify them.
-- workers/rc-widget-websocket/routes/channel-webhook.ts now REJECTS an inbound
-- Meta webhook whose manual connection has no appSecret instead of accepting it
-- unverified, so both fields become required in the connect dialog.
--
-- Mirrors CHAT_CHANNEL_SPECS in lib/channels/catalog.ts (the static fallback);
-- resolveChannelSpec prefers this row, which is why the catalog edit alone is
-- not enough. Idempotent: rewrites each field object in place, so re-running is
-- a no-op.
--
-- NOTE: existing connections created before this change have no appSecret
-- stored. They keep receiving nothing until their owner re-opens the connect
-- dialog and saves the App Secret + verify token from their Meta app.

UPDATE public.integration_providers
SET connect_spec = jsonb_set(
      connect_spec,
      '{fields}',
      (
        SELECT jsonb_agg(
                 CASE
                   WHEN field->>'key' = 'appSecret' THEN field || jsonb_build_object(
                     'label', 'App secret',
                     'placeholder', 'Your Meta app''s App Secret — verifies webhook signatures',
                     'required', true
                   )
                   WHEN field->>'key' = 'verifyToken' THEN field || jsonb_build_object(
                     'label', 'Webhook verify token',
                     'placeholder', 'Same token you enter in Meta webhook setup',
                     'required', true
                   )
                   ELSE field
                 END
                 ORDER BY ordinality
               )
          FROM jsonb_array_elements(connect_spec->'fields') WITH ORDINALITY AS f(field, ordinality)
      )
    ),
    updated_at = now()
WHERE channel_key IN ('whatsapp', 'instagram', 'facebook', 'messenger')
  AND jsonb_typeof(connect_spec->'fields') = 'array'
  AND connect_spec->'fields' @> '[{"key": "appSecret", "required": false}]'::jsonb;
