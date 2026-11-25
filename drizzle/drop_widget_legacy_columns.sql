-- Widget config cleanup (pre-launch, no data to preserve):
--  * chatbot_scripts legacy appearance columns dropped — appearance jsonb is
--    the single home of widget rendering config. Functional columns
--    (widget_token, allowed_domains, collect_user_info,
--    contact_collection_config, is_active) remain.
--  * teams.website_token dropped — chatbot_scripts.widget_token is the single
--    widget auth token.

ALTER TABLE chatbot_scripts
  DROP COLUMN IF EXISTS widget_color,
  DROP COLUMN IF EXISTS widget_position,
  DROP COLUMN IF EXISTS bot_name,
  DROP COLUMN IF EXISTS bot_avatar_url,
  DROP COLUMN IF EXISTS greeting_message,
  DROP COLUMN IF EXISTS welcome_title,
  DROP COLUMN IF EXISTS welcome_subtitle,
  DROP COLUMN IF EXISTS welcome_cta_label,
  DROP COLUMN IF EXISTS welcome_suggested_prompts;

ALTER TABLE teams DROP COLUMN IF EXISTS website_token;
