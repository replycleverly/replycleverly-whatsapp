-- Split the "Powered By (White Label)" footer config out of the appearance
-- jsonb into its own chatbot_scripts.white_label column:
--   { enabled, brandName, logoUrl, disclaimer }
-- Editing enabled/brandName/logoUrl requires the org-level whitelabel
-- entitlement (whitelabel_enabled plan permission — Scale/Enterprise — or the
-- paid add-on, see lib/plans/whitelabel.ts); disclaimer is not gated. The
-- widget worker re-checks the entitlement at serve time.

ALTER TABLE public.chatbot_scripts ADD COLUMN IF NOT EXISTS white_label jsonb;

-- Backfill from the appearance keys the wizard used to write.
UPDATE public.chatbot_scripts
SET white_label = jsonb_build_object(
  'enabled',    COALESCE((appearance ->> 'poweredByEnabled')::boolean, true),
  'brandName',  COALESCE(NULLIF(trim(appearance ->> 'poweredByName'), ''), 'ReplyCleverly'),
  'logoUrl',    COALESCE(appearance -> 'poweredByLogoUrl', 'null'::jsonb),
  'disclaimer', COALESCE(appearance ->> 'disclaimer', '')
)
WHERE appearance IS NOT NULL
  AND white_label IS NULL;

-- The appearance blob no longer carries these keys.
UPDATE public.chatbot_scripts
SET appearance = appearance - 'poweredByEnabled' - 'poweredByName' - 'poweredByLogoUrl' - 'disclaimer'
WHERE appearance IS NOT NULL;
