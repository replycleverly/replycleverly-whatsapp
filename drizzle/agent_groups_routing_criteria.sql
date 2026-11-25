-- Deterministic group routing (no AI): a group picks up an escalation when
-- the conversation's channel / labels match its criteria.
--   channels  — conversation.channel values ('{}' = any channel)
--   label_ids — conversation_labels ids; matches when the conversation
--               carries AT LEAST ONE of them ('{}' = any label)
-- A group with NO criteria at all is manual-only: it never auto-picks up.
-- When several groups match, the most specific wins (channel+label beats a
-- single criterion), ties broken by display_name. If the matched group has
-- no eligible agents, assignment spills over to the whole team pool.

ALTER TABLE public.agent_groups
  ADD COLUMN IF NOT EXISTS channels text[] NOT NULL DEFAULT '{}',
  ADD COLUMN IF NOT EXISTS label_ids uuid[] NOT NULL DEFAULT '{}';
