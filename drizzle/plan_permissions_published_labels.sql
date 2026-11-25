-- ReplyCleverly — align plan_permissions display labels with the published
-- pricing page row names (2026-07 matrix). The label drives what the
-- pricing_plans_with_features view (and any admin UI) shows publicly.
-- Three labels differed from the live pricing page:
--
--   smart_booking_enabled    'Smart Booking'   → 'Booking & Reservations'
--   ai_chat_assist_enabled   'AI Chat Assist'  → 'AI Smart Assist'
--   online_payments_enabled  'Online Payments' → 'Payment Integration'
--
-- Idempotent.

UPDATE public.plan_permissions AS pp
SET label = v.new_label, updated_at = now()
FROM (VALUES
  ('smart_booking_enabled', 'Booking & Reservations'),
  ('ai_chat_assist_enabled', 'AI Smart Assist'),
  ('online_payments_enabled', 'Payment Integration')
) AS v(code, new_label)
WHERE pp.permission_code = v.code
  AND pp.label IS DISTINCT FROM v.new_label;
