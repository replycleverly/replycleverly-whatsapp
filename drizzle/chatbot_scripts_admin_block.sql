-- Platform-admin block for a widget, separate from the tenant's is_active
-- switch. When admin_blocked is true the widget is blocked at the platform
-- level regardless of is_active: the widget worker stops serving it
-- (is_widget_enabled = is_active AND NOT admin_blocked) and the tenant cannot
-- use it. Only the platform admin panel sets/clears this; the tenant cannot.
--   - admin_blocked      (bool, NOT NULL default false)
--   - admin_blocked_at   (timestamptz) — when the block was last applied
--   - admin_block_reason (text)        — optional reason shown to support

ALTER TABLE public.chatbot_scripts
  ADD COLUMN IF NOT EXISTS admin_blocked boolean NOT NULL DEFAULT false;
ALTER TABLE public.chatbot_scripts
  ADD COLUMN IF NOT EXISTS admin_blocked_at timestamptz;
ALTER TABLE public.chatbot_scripts
  ADD COLUMN IF NOT EXISTS admin_block_reason text;
