-- Audit columns for conversation_labels: who/when for updates and soft
-- deletes, plus request metadata (ipAddress/userAgent per operation) captured
-- on create/update/delete. This metadata will later feed an audit table in
-- Cloudflare R2.

ALTER TABLE public.conversation_labels
  ADD COLUMN metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN updated_by UUID DEFAULT NULL
    REFERENCES public.user_profile(id) ON DELETE SET NULL,
  ADD COLUMN deleted_at TIMESTAMPTZ DEFAULT NULL,
  ADD COLUMN deleted_by UUID DEFAULT NULL
    REFERENCES public.user_profile(id) ON DELETE SET NULL;
