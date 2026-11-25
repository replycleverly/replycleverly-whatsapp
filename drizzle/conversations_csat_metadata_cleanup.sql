-- Drop the legacy conversation-CSAT keys from conversations.metadata.
--
-- Run ONLY after drizzle/conversations_csat_columns.sql has been applied AND
-- both writers are live on the columns:
--   * the dashboard (lib/conversations/resolve.ts)
--   * the chat worker (workers/rc-widget-websocket — ChatRoom)
-- An older worker still deployed against metadata would silently lose the
-- pending flag, so nothing here is safe to run early. It is also idempotent and
-- can be re-run after the fact to sweep stragglers.

UPDATE public.conversations
SET metadata = metadata - 'csat' - 'csatPending' - 'csatRequestedAt'
WHERE metadata ?| ARRAY['csat', 'csatPending', 'csatRequestedAt'];
