-- Questionnaire invitations — a personal link per send, tied to the
-- conversation, ticket and contact it was sent for — and the per-business
-- automatic-send settings.
--
-- WHY A ROW PER SEND
-- The questionnaire's own public link (questionnaires.public_token) is
-- anonymous: anyone may answer, any number of times, and nothing says who they
-- were. An invitation is one send to one customer. Its token is the link they
-- get, so a response through it is attributed to that conversation / ticket /
-- contact, it can be answered ONCE, and "sent vs answered" becomes a count.
--
-- AUTOMATIC SENDS (questionnaire_automations)
-- One row per business per trigger:
--   • conversation_resolved — the chat ends: an agent resolves it in the
--     dashboard, or a chat the AI handled alone winds down in the chat worker
--     (sign-off, idle, unanswered follow-up; the worker asks the dashboard via
--     /api/internal/questionnaires/*). The link is posted in the chat BEFORE
--     the CSAT question (CSAT is kept; it stays the last message so the
--     customer's next reply is still read as the rating).
--   • ticket_closed — a ticket first becomes RESOLVED or CLOSED; the link is
--     emailed to the customer through the business's SMTP, alongside the ticket
--     CSAT email.
-- Each conversation / ticket gets at most ONE automatic send per trigger,
-- enforced by the partial unique indexes below rather than by application
-- checks, so a double-click or a retried request cannot send twice.
--
-- DEPLOY ORDERING
-- Lands BEFORE the build that reads it, and AFTER
-- 20261013000000_questionnaires.sql. Every object is new or a nullable column.
-- Idempotent throughout.

-- ---------- Invitations ------------------------------------------------------
create table if not exists public.questionnaire_invitations (
  id                uuid primary key default public.uuid_generate_v7(),
  questionnaire_id  uuid not null references public.questionnaires(id) on delete cascade,
  team_id           uuid not null references public.teams(id) on delete cascade,
  -- The personal link: /public/q/<token>.
  token             text not null,
  -- How it was delivered.
  channel           text not null,
  -- What sent it: an agent by hand, or one of the automations.
  trigger           text not null default 'manual',
  conversation_id   uuid references public.conversations(id) on delete set null,
  ticket_id         uuid references public.tickets(id) on delete set null,
  contact_id        uuid references public.contacts(id) on delete set null,
  recipient_email   text,
  -- The teammate who sent it by hand; null for automatic sends.
  sent_by           uuid references public.user_profile(id) on delete set null,
  -- pending: created, delivery not yet confirmed. sent: delivered to the chat
  -- or the mail server. failed: delivery was attempted and did not happen.
  status            text not null default 'pending',
  error             text,
  created_at        timestamptz not null default now(),
  sent_at           timestamptz,
  responded_at      timestamptz,
  constraint questionnaire_invitations_token_unique unique (token),
  constraint questionnaire_invitations_channel_valid
    check (channel in ('chat', 'email')),
  constraint questionnaire_invitations_trigger_valid
    check (trigger in ('manual', 'conversation_resolved', 'ticket_closed')),
  constraint questionnaire_invitations_status_valid
    check (status in ('pending', 'sent', 'failed'))
);

comment on table public.questionnaire_invitations is
  'One send of a questionnaire to one customer. token is their personal link; a response through it is attributed to conversation_id / ticket_id / contact_id and can be submitted once.';

create index if not exists questionnaire_invitations_questionnaire_idx
  on public.questionnaire_invitations (questionnaire_id, created_at desc);

create index if not exists questionnaire_invitations_conversation_idx
  on public.questionnaire_invitations (conversation_id)
  where conversation_id is not null;

create index if not exists questionnaire_invitations_ticket_idx
  on public.questionnaire_invitations (ticket_id)
  where ticket_id is not null;

-- At most one AUTOMATIC send per conversation / ticket — the idempotency of
-- the automations lives here, so a race or a retry inserts nothing.
create unique index if not exists questionnaire_invitations_one_auto_per_conversation
  on public.questionnaire_invitations (conversation_id)
  where trigger = 'conversation_resolved';

create unique index if not exists questionnaire_invitations_one_auto_per_ticket
  on public.questionnaire_invitations (ticket_id)
  where trigger = 'ticket_closed';

alter table public.questionnaire_invitations enable row level security;

-- ---------- Responses: who answered -----------------------------------------
alter table public.questionnaire_responses
  add column if not exists invitation_id uuid
    references public.questionnaire_invitations(id) on delete set null,
  add column if not exists conversation_id uuid
    references public.conversations(id) on delete set null,
  add column if not exists ticket_id uuid
    references public.tickets(id) on delete set null,
  add column if not exists contact_id uuid
    references public.contacts(id) on delete set null;

-- One response per personal link. Anonymous (shared-link) responses have no
-- invitation and are unaffected.
create unique index if not exists questionnaire_responses_one_per_invitation
  on public.questionnaire_responses (invitation_id)
  where invitation_id is not null;

create index if not exists questionnaire_responses_conversation_idx
  on public.questionnaire_responses (conversation_id)
  where conversation_id is not null;

-- ---------- Automatic sends --------------------------------------------------
create table if not exists public.questionnaire_automations (
  team_id           uuid not null references public.teams(id) on delete cascade,
  trigger           text not null,
  -- Null once the chosen questionnaire is gone; the automation then sends
  -- nothing until a new one is picked.
  questionnaire_id  uuid references public.questionnaires(id) on delete set null,
  is_enabled        boolean not null default false,
  -- The words sent with the link (chat message / email body). Null = default.
  message           text,
  -- Email subject; ticket_closed only. Null = default.
  subject           text,
  updated_by        uuid references public.user_profile(id) on delete set null,
  created_at        timestamptz not null default now(),
  updated_at        timestamptz,
  primary key (team_id, trigger),
  constraint questionnaire_automations_trigger_valid
    check (trigger in ('conversation_resolved', 'ticket_closed'))
);

comment on table public.questionnaire_automations is
  'Per-business automatic questionnaire sends: after an agent resolves a conversation (link posted in chat) and after a ticket is closed (link emailed). Off by default; gated additionally by teams.is_questionnaires_enabled and app_config questionnaires.enabled.';

create or replace trigger questionnaire_automations_set_updated_at
  before update on public.questionnaire_automations
  for each row execute function public.set_updated_at();

alter table public.questionnaire_automations enable row level security;
