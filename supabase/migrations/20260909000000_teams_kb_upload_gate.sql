-- teams.is_kb_upload_enabled — per-business gate on knowledge base uploads.
--
-- WHY
-- Ingestion is the one tenant action that spends our money before it earns any:
-- every upload runs extraction on Cloud Run (Gemini/OpenAI) and then embedding
-- on rc-knowledge-embedder, and CLAUDE.md's ingestion rule is explicit that this
-- work is recorded at `credits = 0` — it never touches the monthly answer
-- allowance, so no existing limit slows it down. Nothing today can stop a single
-- business from uploading indefinitely, and the account-level switches are all
-- too blunt to use for it: `is_active`/`status` suspend the whole account and
-- `channels_enabled` takes the widget off the air. This is the narrow one —
-- the business keeps answering customers from what it has already indexed, and
-- only new material is refused.
--
-- SEMANTICS
--   true  (default) — the business may add knowledge base items.
--   false           — every ingestion entry point refuses: file/image upload,
--                     reference link, and the manual TEXT/FAQ forms that
--                     complete inline without a model call. Retrieval is
--                     untouched; already-indexed rows keep serving answers.
--
-- Deliberately NOT a suspension of existing content. Hiding a business's
-- knowledge is what approval_status = SUSPENDED_BY_ADMIN is for (see
-- 20260909000100_approval_status_suspended_by_admin.sql); this column only
-- closes the door on new writes.
--
-- DEFAULT true is the safe direction: existing businesses keep working exactly
-- as they do now, and the gate is something an operator has to switch OFF.
--
-- ENFORCEMENT: per CLAUDE.md this is a server-side rule, not a disabled button.
-- Every server action and route handler that creates a knowledge_document_chunks
-- row must re-read this column after its permission/team-scope checks and reject
-- with a customer-language message; the UI additionally disables the upload
-- controls with a tooltip carrying the same reason.
--
-- DEPLOY ORDERING: this lands BEFORE the dashboard build that reads it — the
-- column must exist for the gate to compile against. Safe on its own: nothing
-- reads it until that build ships, and it defaults to the current behaviour.

alter table public.teams
  add column if not exists is_kb_upload_enabled boolean not null default true;

comment on column public.teams.is_kb_upload_enabled is
  'Gate on ADDING knowledge base material. When false every ingestion path (file, image, reference link, manual text/FAQ) is refused for this business; retrieval and already-indexed rows are unaffected. Distinct from is_active/status (account lifecycle) and channels_enabled (customer-facing channels), and distinct from suspending existing knowledge (knowledge_document_chunks.approval_status = SUSPENDED_BY_ADMIN).';
