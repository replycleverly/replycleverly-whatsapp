-- ReplyCleverly — new plan permission: whitelabel is included by default on
-- Scale and Enterprise (mirrors the existing sso_saml_enabled pattern), and
-- remains a $25/mo self-serve add-on for plans below Scale.
INSERT INTO public.plan_permissions (permission_code, default_value, label, data_type, description, is_active)
VALUES ('whitelabel_enabled', 'false', 'White Labeling', 'boolean', 'Remove "Powered by ReplyCleverly" branding across the organization''s customer-facing experiences.', true)
ON CONFLICT (permission_code) DO NOTHING;

INSERT INTO public.plan_permissions_assignment (id, permission_code, plan_id, limit_value, is_active)
VALUES
  (gen_random_uuid(), 'whitelabel_enabled', 'scale', 'true', true),
  (gen_random_uuid(), 'whitelabel_enabled', 'enterprise', 'true', true)
ON CONFLICT DO NOTHING;
