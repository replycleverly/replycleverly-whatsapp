-- Seed the knowledge upload limits as app_config rows: the largest file and
-- image a business may upload, and the MIME types each accepts.
--
-- WHY ROWS, when a missing row already means "use the code default"? These four
-- numbers/lists were constants in lib/knowledge/upload-limits.ts — changing one
-- meant a release, and the admin console (which lists what is in this table) had
-- no way to show them. Seeding them at their CURRENT values changes no behaviour
-- and makes them visible and editable from the admin panel without a deploy.
-- Same reasoning as 20260909000300_app_config_kb_upload_enabled.sql.
--
-- WHAT EACH DOES
--   knowledge.max_file_mb          number > 0. Largest knowledge FILE, in MB.
--   knowledge.max_image_mb         number > 0. Largest knowledge IMAGE, in MB.
--   knowledge.allowed_file_types   JSON list of MIME types a FILE upload may be.
--   knowledge.allowed_image_types  JSON list of MIME types an IMAGE upload may be.
-- They apply to every business, in both the customer dashboard and the admin
-- panel's "Add knowledge" (the two read the same rows, so a limit one accepts is
-- never one the other refuses). A malformed value (non-number, zero, negative,
-- empty list) falls back to the code default rather than being coerced — a bad
-- edit must never become "no uploads" or "unlimited". To stop uploads altogether
-- use knowledge.upload_enabled, not an empty list.
--
-- NOT HERE: the 2.5 MB presign threshold. It is a consequence of the host's
-- request-body ceiling, not a business setting, so it stays in code.
--
-- The readers are lib/knowledge/upload-limits-config.ts (the dashboard) and
-- lib/admin/kb-upload-limits.ts (the admin panel); the keys are declared in
-- lib/app-config/keys.ts and must match these rows exactly.
--
-- DEPLOY ORDERING: after 20260909000200_app_config.sql (the table). Safe in
-- either order relative to the builds that read it: a missing row is the code
-- default, which is exactly what is seeded, so this is a no-op until an operator
-- edits a value. Land it (and the dashboard reader) BEFORE the admin panel build
-- that reads and edits it.
--
-- ON CONFLICT DO NOTHING, deliberately NOT DO UPDATE: re-running this migration
-- must never overwrite a limit an operator has deliberately changed.

insert into public.app_config (key, value, description)
values
  (
    'knowledge.max_file_mb',
    '20'::jsonb,
    'Largest knowledge base file a business may upload, in megabytes (a number greater than 0). Applies to every business, in the customer dashboard and the admin panel. A missing or invalid value falls back to 20.'
  ),
  (
    'knowledge.max_image_mb',
    '20'::jsonb,
    'Largest knowledge base image a business may upload, in megabytes (a number greater than 0). Applies to every business. A missing or invalid value falls back to 20.'
  ),
  (
    'knowledge.allowed_file_types',
    '["application/pdf","application/vnd.openxmlformats-officedocument.wordprocessingml.document","text/plain","text/markdown","text/csv","application/vnd.openxmlformats-officedocument.spreadsheetml.sheet","application/vnd.openxmlformats-officedocument.presentationml.presentation","image/png","image/jpeg","image/jpg","image/webp","image/gif"]'::jsonb,
    'MIME types a knowledge base file upload may have, as a JSON list. Removing a type stops new uploads of it; files already uploaded are untouched. An empty or invalid list falls back to the default list — to stop uploads altogether use knowledge.upload_enabled.'
  ),
  (
    'knowledge.allowed_image_types',
    '["image/png","image/jpeg","image/jpg","image/webp","image/gif"]'::jsonb,
    'MIME types a knowledge base image upload may have, as a JSON list. An empty or invalid list falls back to the default list — to stop uploads altogether use knowledge.upload_enabled.'
  )
on conflict (key) do nothing;
