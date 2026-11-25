-- Audit trail: dedicated, append-only action log.
-- Run once in Supabase → SQL Editor.

create table if not exists public.audit_events (
  id          uuid primary key default gen_random_uuid(),
  team_id     uuid not null references public.teams(id) on delete cascade,
  org_id      uuid references public.organizations(id) on delete set null,
  actor_id    uuid references public.user_profile(id) on delete set null,
  actor_name  text,
  action      text not null,
  label       text not null,
  category    text not null default 'General',
  detail      text,
  metadata    jsonb not null default '{}'::jsonb,
  created_at  timestamptz not null default now()
);

create index if not exists idx_audit_events_team_created
  on public.audit_events (team_id, created_at desc);
