-- Telegram — show the Telegram Business connect flow on the integrations card.
--
-- Points the `telegram` catalog row at auth_mode 'telegram_business' (see
-- 20261005000000_telegram_business.sql for the mechanism). The dialog's main
-- tab links the customer's Telegram account to our shared bot; its fallback tab
-- ("Use your own bot") reads connect_spec.fields — just the BotFather token,
-- since the dashboard derives the bot id from it and registers the webhook
-- itself — and connect_spec.setupGuide for the how-to.
--
-- Deploy ordering: land AFTER the dashboard and chat worker that understand
-- 'telegram_business'. Older dashboard code doesn't know the mode and would fall
-- back to the old pasted-token form, which never worked for Telegram anyway.
--
-- Reverting is the same UPDATE with auth_mode 'manual'.
--
-- Idempotent and non-clobbering: only flips a row still on 'manual', so a re-run
-- never overwrites a value an operator has since changed.

UPDATE public.integration_providers
SET auth_mode = 'telegram_business',
    connect_spec = jsonb_build_object(
      'fields', jsonb_build_array(
        jsonb_build_object(
          'key', 'botToken',
          'label', 'Bot token',
          'secret', true,
          'required', true,
          'placeholder', '123456789:AAH…'
        )
      ),
      'setupGuide', jsonb_build_object(
        'title', 'Create your bot',
        'steps', jsonb_build_array(
          'In Telegram, open @BotFather and send /newbot.',
          'Choose a name and a username ending in "bot".',
          'Copy the token BotFather sends you and paste it below.'
        )
      )
    ),
    updated_at = now()
WHERE key = 'telegram'
  AND auth_mode = 'manual';
