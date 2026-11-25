-- Team-inbox read cursor for conversations.
-- Unread = a customer message with created_at > last_read_at (NULL = never
-- opened by an agent). Stamped by the dashboard when an agent opens a
-- conversation (lib/conversations/queries.ts markConversationRead).
-- Applied to the primary Supabase project on 2026-07-10 via MCP migration
-- `add_conversations_last_read_at`; run manually on other environments.
ALTER TABLE public.conversations
  ADD COLUMN IF NOT EXISTS last_read_at timestamptz;
