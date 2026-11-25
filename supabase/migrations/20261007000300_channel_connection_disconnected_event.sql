-- Allow the admin app to record a 'disconnected' audit event when staff remove
-- a team's WhatsApp connection (the row and its Vault secret are deleted;
-- channel_connection_events.connection_id goes NULL via ON DELETE SET NULL).
ALTER TABLE public.channel_connection_events
  DROP CONSTRAINT IF EXISTS channel_connection_events_action_check;

ALTER TABLE public.channel_connection_events
  ADD CONSTRAINT channel_connection_events_action_check
  CHECK (action IN ('connected', 'key_rotated', 'activated', 'deactivated', 'provider_changed', 'disconnected'));
