-- ReplyCleverly — add the plan permission codes missing from the published
-- feature matrix so plan gating can be fully data-driven (no hardcoded
-- entitlements). Existing codes and their assignments are NOT touched.
--
-- New codes (all default 'false' — disabled unless a plan assignment
-- enables them):
--   ai_response_enabled          → every plan incl. Free
--   ai_customer_service_enabled  → Growth+
--   ai_customer_review_enabled   → Growth+
--   api_integrations_enabled     → Scale+
--   webhooks_enabled             → Scale+
--   ai_voice_enabled             → every plan incl. Free (label NULL =
--                                  internal-only, not shown on pricing page)
--
-- Channels stay on the single existing `enabled_channels` code (website|all)
-- — no per-channel codes, per product decision. Idempotent: WHERE NOT EXISTS
-- guards (plan_permissions_assignment has no unique key on
-- (permission_code, plan_id), so ON CONFLICT alone would not protect re-runs).

INSERT INTO public.plan_permissions
  (permission_code, default_value, label, data_type, description, is_active)
VALUES
  ('ai_response_enabled', 'false', 'AI Response', 'boolean',
   'Autonomous AI replies to customer messages.', true),
  ('ai_customer_service_enabled', 'false', 'AI Customer Service', 'boolean',
   'AI customer service product (ticketing, live-agent workflows).', true),
  ('ai_customer_review_enabled', 'false', 'AI Customer Review', 'boolean',
   'AI review management product (review inbox, AI reply drafts).', true),
  ('api_integrations_enabled', 'false', 'API Integration', 'boolean',
   'ReplyCleverly API keys and external API connections.', true),
  ('webhooks_enabled', 'false', 'Webhook Integration', 'boolean',
   'Outbound webhooks to customer systems.', true),
  ('ai_voice_enabled', 'false', NULL, 'boolean',
   'AI Voice calling channels (Twilio/Telnyx/Exotel/SIP). Internal gate — not shown on the pricing page.', true)
ON CONFLICT (permission_code) DO NOTHING;

INSERT INTO public.plan_permissions_assignment
  (id, permission_code, plan_id, limit_value, is_active)
SELECT gen_random_uuid(), v.code, v.plan, 'true', true
FROM (VALUES
  -- AI Response: every plan, including Free.
  ('ai_response_enabled', 'free'),
  ('ai_response_enabled', 'starter'),
  ('ai_response_enabled', 'growth'),
  ('ai_response_enabled', 'scale'),
  ('ai_response_enabled', 'enterprise'),
  -- AI Customer Service: Growth and up.
  ('ai_customer_service_enabled', 'growth'),
  ('ai_customer_service_enabled', 'scale'),
  ('ai_customer_service_enabled', 'enterprise'),
  -- AI Customer Review: Growth and up.
  ('ai_customer_review_enabled', 'growth'),
  ('ai_customer_review_enabled', 'scale'),
  ('ai_customer_review_enabled', 'enterprise'),
  -- API Integration: Scale and up.
  ('api_integrations_enabled', 'scale'),
  ('api_integrations_enabled', 'enterprise'),
  -- Webhook Integration: Scale and up.
  ('webhooks_enabled', 'scale'),
  ('webhooks_enabled', 'enterprise'),
  -- AI Voice: every plan, including Free (mirrors current behavior).
  ('ai_voice_enabled', 'free'),
  ('ai_voice_enabled', 'starter'),
  ('ai_voice_enabled', 'growth'),
  ('ai_voice_enabled', 'scale'),
  ('ai_voice_enabled', 'enterprise')
) AS v(code, plan)
WHERE NOT EXISTS (
  SELECT 1 FROM public.plan_permissions_assignment a
  WHERE a.permission_code = v.code AND a.plan_id = v.plan
);
