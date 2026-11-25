-- Remove the dormant pre-chat contact-capture feature ("System B") from
-- chatbot_scripts. The widget worker (rc-widget-websocket) and the embedded
-- widget (public/widget/frame.html + widget/src/script.js) no longer read or
-- serve these columns:
--   - collect_user_info        (bool)  — gated a pre-chat contact form
--   - contact_collection_config (jsonb) — the form's field definitions
-- User-info collection is handled entirely by the AI conversational flow via
-- teams.data_collection_config.
--
-- DEPLOY ORDER: ship the updated worker + widget bundle BEFORE running this
-- migration. The old worker's chatbot_scripts SELECT names these columns, so
-- dropping them first would break widget-config serving for the live worker.

ALTER TABLE public.chatbot_scripts DROP COLUMN IF EXISTS collect_user_info;
ALTER TABLE public.chatbot_scripts DROP COLUMN IF EXISTS contact_collection_config;
