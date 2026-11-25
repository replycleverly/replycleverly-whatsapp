-- Promote contact identity identifiers from metadata jsonb to first-class
-- columns — they are matched on every inbound channel message and every
-- verified setUser call, so they need real columns and indexes.
--
--   external_user_id  — the provider's id for the sender (WhatsApp/IG psid,
--                       Telegram chat id, ...), written by channel intake.
--   verified_user_id  — the tenant's user id from the widget setUser flow.
--   identity_verified — true once a tenant-vouched (HMAC-verified) identity
--                       has been linked to this contact.
--
-- Backfills from the metadata keys the worker wrote before this migration.
-- Mirrored in Drizzle (lib/db/schema.ts contacts).

ALTER TABLE public.contacts
  ADD COLUMN IF NOT EXISTS external_user_id text,
  ADD COLUMN IF NOT EXISTS verified_user_id text,
  ADD COLUMN IF NOT EXISTS identity_verified boolean NOT NULL DEFAULT false;

UPDATE public.contacts
   SET external_user_id = metadata->>'externalUserId'
 WHERE external_user_id IS NULL AND metadata->>'externalUserId' IS NOT NULL;

UPDATE public.contacts
   SET verified_user_id = metadata->>'verifiedUserId'
 WHERE verified_user_id IS NULL AND metadata->>'verifiedUserId' IS NOT NULL;

UPDATE public.contacts
   SET identity_verified = true
 WHERE identity_verified = false AND (metadata->>'identityVerified') = 'true';

CREATE INDEX IF NOT EXISTS idx_contacts_team_channel_external_user
  ON public.contacts (team_id, channel, external_user_id)
  WHERE external_user_id IS NOT NULL AND is_deleted = false;

CREATE INDEX IF NOT EXISTS idx_contacts_team_verified_user
  ON public.contacts (team_id, verified_user_id)
  WHERE verified_user_id IS NOT NULL AND is_deleted = false;
