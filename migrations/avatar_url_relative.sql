-- Convert existing widget avatar URLs in chatbot_scripts.appearance.avatarUrl
-- from absolute public URLs to host-independent (relative) object paths, with a
-- ?v= cache-buster (the avatar object name is reused across uploads).
--
-- Before: "https://<r2-host>/widget/<teamId>/avatar"
-- After:  "widget/<teamId>/avatar?v=<epoch>"
--
-- Readers (dashboard readWidgetConfig + widget worker widget-config) resolve the
-- relative path back to an absolute URL at read time, and legacy absolute values
-- still pass through unchanged — so this backfill is idempotent and safe.

UPDATE public.chatbot_scripts
SET appearance = jsonb_set(
      appearance,
      '{avatarUrl}',
      to_jsonb(
        -- strip the "scheme://host/" prefix and any existing query string,
        -- then append a fresh cache-buster.
        regexp_replace(
          regexp_replace(appearance ->> 'avatarUrl', '^https?://[^/]+/', ''),
          '\?.*$',
          ''
        ) || '?v=' || (extract(epoch from now())::bigint)::text
      )
    ),
    updated_at = now()
WHERE appearance ->> 'avatarUrl' ~ '^https?://';
