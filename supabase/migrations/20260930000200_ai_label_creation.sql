-- AI label creation — per-team toggle, and who/what created a label.
--
-- WHAT THIS IS
-- The chat worker (workers/rc-widget-websocket, utils/ai-labelling-runner.ts)
-- can already APPLY a team's existing labels. This lets it also CREATE a new one
-- when none fits the conversation — but only for a team that has switched that
-- on. With the toggle off the AI only applies existing labels, as before.
--
-- 1. teams.is_ai_label_creation_enabled — the per-business switch. OFF by
--    default: creating labels is opt-in. Platform-wide kill switch (stops ALL AI
--    labelling, applying and creating): app_config key labels.ai_enabled.
--
-- 2. conversation_labels.created_by_ai — explicit origin. NOT inferred from
--    created_by IS NULL: created_by is ON DELETE SET NULL, so deleting the
--    person who made a label also blanks it, and "AI-made" and "creator left"
--    would be indistinguishable. AI-created labels leave created_by NULL.
--
-- 3. conversation_labels.reviewed_at / reviewed_by — an OPTIONAL human review
--    marker. It gates NOTHING: an AI-created label is usable the moment it
--    exists, reviewed or not. It only lets the Labels page show "AI-created,
--    not yet reviewed" and offer an Approve button. Labels made by a person, and
--    every pre-existing label, are not subject to review (reviewed_at stays NULL
--    and created_by_ai is false, so the page shows no badge).
--
-- Deploy ordering: the columns land BEFORE the dashboard and worker code that
-- reads them. Nothing here changes behaviour on its own: the toggle defaults to
-- off and the new label columns default to "human, nothing to review".

alter table public.teams
  add column if not exists is_ai_label_creation_enabled boolean not null default false;

comment on column public.teams.is_ai_label_creation_enabled is
  'Per-business gate on AI label creation. When true the chat worker may create a new conversation label (created_by_ai = true) when none of the business''s existing labels fits; when false it only applies existing labels. Defaults to false. Platform-wide equivalent: app_config key labels.ai_enabled, which stops all AI labelling when false.';

alter table public.conversation_labels
  add column if not exists created_by_ai boolean not null default false,
  add column if not exists reviewed_at   timestamptz,
  add column if not exists reviewed_by   uuid references public.user_profile(id) on delete set null;

comment on column public.conversation_labels.created_by_ai is
  'true = created by the AI runtime (chat worker); false = created by a person. Explicit on purpose: created_by is nullable and ON DELETE SET NULL, so a NULL there cannot tell an AI label from one whose creator was deleted. AI-created labels leave created_by NULL.';
comment on column public.conversation_labels.reviewed_at is
  'Optional human review of an AI-created label. NULL = not reviewed. Does NOT gate anything: a label is usable by the AI the moment it exists. A person editing an AI-created label counts as reviewing it.';
