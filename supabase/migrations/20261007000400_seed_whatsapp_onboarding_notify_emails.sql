-- Move the WhatsApp onboarding recipients from the ONBOARDING_NOTIFY_EMAILS env
-- var to app_config, so staff can change them from the admin panel without a
-- deploy. Value is a JSON array of email addresses.
--
-- Deploy ordering: this lands BEFORE the dashboard code that reads it (the code
-- still falls back to the env var while the row is absent or empty).
-- Seeded ON CONFLICT DO NOTHING so a re-run never overwrites an operator edit.
INSERT INTO public.app_config (key, value, description)
VALUES (
  'whatsapp.onboarding_notify_emails',
  '["rafiedacheri@gmail.com"]'::jsonb,
  'Staff email addresses notified when a customer requests WhatsApp setup. A JSON list of addresses; if empty, nobody is emailed and the request is refused.'
)
ON CONFLICT (key) DO NOTHING;
