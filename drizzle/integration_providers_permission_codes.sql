-- Point every integration_providers row at a real plan_permissions code
-- (previously chat/voice/payment rows carried legacy PlanFeatures matrix
-- keys like 'whatsapp' / 'aiVoice' that don't exist in plan_permissions):
--  - chat channels → 'enabled_channels' (text code; unlocked when the plan's
--    value is 'all' — matches how channels are governed collectively)
--  - voice providers → 'ai_voice_enabled'
--  - payment gateway → 'online_payments_enabled'
-- Idempotent.

UPDATE public.integration_providers
SET plan_permission_key = 'enabled_channels', updated_at = now()
WHERE key IN ('whatsapp', 'instagram', 'facebook', 'telegram', 'line', 'twitter', 'sms', 'tiktok')
  AND plan_permission_key IS DISTINCT FROM 'enabled_channels';

UPDATE public.integration_providers
SET plan_permission_key = 'ai_voice_enabled', updated_at = now()
WHERE key IN ('twilio_voice', 'telnyx', 'exotel', 'sip')
  AND plan_permission_key IS DISTINCT FROM 'ai_voice_enabled';

UPDATE public.integration_providers
SET plan_permission_key = 'online_payments_enabled', updated_at = now()
WHERE key = 'payment_gateway'
  AND plan_permission_key IS DISTINCT FROM 'online_payments_enabled';
