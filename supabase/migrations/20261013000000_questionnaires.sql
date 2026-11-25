-- Questionnaires — a business builds its own form (Google-Forms style), shares
-- a public link, and reads the answers back in the dashboard.
--
-- WHAT THIS IS
-- Two tables. `questionnaires` holds the form itself; its questions live in a
-- jsonb array on the row rather than in a child table, because the builder
-- always saves the whole form at once and a question never exists outside its
-- form. `questionnaire_responses` holds one submission each, with the answers
-- keyed by question id AND a snapshot of the questions as they were when the
-- person answered — editing a published form must never change what an old
-- answer appears to be answering.
--
-- TWO SWITCHES, BOTH MUST BE ON to create, publish or collect answers:
--   • teams.is_questionnaires_enabled — this business (default FALSE: the
--     feature is opt-in, like booking).
--   • app_config 'questionnaires.enabled' — every business at once, written by
--     the admin panel.
-- Neither switch hides or deletes anything: existing questionnaires and their
-- responses stay readable, editable and exportable. The rule lives in
-- lib/questionnaires/gate.ts.
--
-- DEPLOY ORDERING
-- Lands BEFORE the build that reads it — every object here is new and nothing
-- queries it until that build ships. Idempotent throughout.

-- ---------- Per-business gate ------------------------------------------------
alter table public.teams
  add column if not exists is_questionnaires_enabled boolean not null default false;

comment on column public.teams.is_questionnaires_enabled is
  'Per-business gate on questionnaires. When false this business cannot create or publish a questionnaire and its public links refuse new answers; existing questionnaires and responses stay visible and exportable. Defaults to false (opt-in). Platform-wide equivalent: app_config key questionnaires.enabled. BOTH must be true (lib/questionnaires/gate.ts).';

-- ---------- Platform-wide kill switch ---------------------------------------
-- Seeded at its current value so an operator can find it in the admin panel.
-- ON CONFLICT DO NOTHING, never DO UPDATE: re-running this must not resurrect
-- `true` over a deliberate `false`.
insert into public.app_config (key, value, description)
values (
  'questionnaires.enabled',
  'true'::jsonb,
  'Platform-wide switch for questionnaires. Set to false to stop every business from publishing questionnaires and collecting new answers at once. Existing questionnaires and responses stay readable and exportable. Per-business equivalent: teams.is_questionnaires_enabled.'
)
on conflict (key) do nothing;

-- ---------- Permission slugs -------------------------------------------------
-- Scope BOTH: a branch manager runs their own branch's surveys, and the
-- team-resolution layer keeps them there.
insert into public.permission_slugs
  (slug, category, label, description, allowed_scope, is_active, sort_order)
values
  ('questionnaire.view', 'Questionnaires', 'View Questionnaires',
   'Open the Questionnaires screens and read responses for the selected business.',
   'BOTH', true, 109),
  ('questionnaire.manage', 'Questionnaires', 'Manage Questionnaires',
   'Create, edit, publish, close and delete questionnaires, and turn the feature on or off for the business.',
   'BOTH', true, 110)
on conflict (slug) do nothing;

insert into public.permission_slug_hierarchy
  (parent_permission_slug, child_permission_slug, is_active)
values ('questionnaire.manage', 'questionnaire.view', true)
on conflict do nothing;

-- ---------- Questionnaires ---------------------------------------------------
create table if not exists public.questionnaires (
  id                 uuid primary key default public.uuid_generate_v7(),
  team_id            uuid not null references public.teams(id) on delete cascade,
  title              text not null,
  description        text,
  -- Shown after a successful submission. Null = the generic thank-you.
  thank_you_message  text,
  -- [{ id, type, label, description?, required, options? }] — validated by
  -- lib/questionnaires/validation.ts on every write.
  questions          jsonb not null default '[]'::jsonb,
  -- draft: only the business sees it. published: the public link accepts
  -- answers. closed: the link shows "no longer accepting responses".
  status             text not null default 'draft',
  -- The unguessable part of the public link (/public/q/<token>). Never the id:
  -- ids are v7 uuids and leak their creation time and ordering.
  public_token       text not null,
  published_at       timestamptz,
  created_by         uuid references public.user_profile(id) on delete set null,
  is_deleted         boolean not null default false,
  deleted_at         timestamptz,
  created_at         timestamptz not null default now(),
  updated_at         timestamptz,
  constraint questionnaires_title_not_blank check (length(btrim(title)) > 0),
  constraint questionnaires_status_valid
    check (status in ('draft', 'published', 'closed')),
  constraint questionnaires_questions_is_array
    check (jsonb_typeof(questions) = 'array'),
  constraint questionnaires_public_token_unique unique (public_token)
);

comment on table public.questionnaires is
  'A form a business builds in the dashboard and shares by public link. Questions are a jsonb array on the row; answers live in questionnaire_responses.';

create index if not exists questionnaires_team_idx
  on public.questionnaires (team_id, created_at desc)
  where is_deleted = false;

-- ---------- Responses --------------------------------------------------------
create table if not exists public.questionnaire_responses (
  id                  uuid primary key default public.uuid_generate_v7(),
  questionnaire_id    uuid not null references public.questionnaires(id) on delete cascade,
  team_id             uuid not null references public.teams(id) on delete cascade,
  -- { "<question id>": <string | string[] | number> }
  answers             jsonb not null default '{}'::jsonb,
  -- The questions exactly as the respondent saw them.
  questions_snapshot  jsonb not null default '[]'::jsonb,
  -- Where the answer came from. Only 'link' today; the column exists so chat
  -- and email delivery do not need a migration.
  source              text not null default 'link',
  submitted_at        timestamptz not null default now(),
  constraint questionnaire_responses_answers_is_object
    check (jsonb_typeof(answers) = 'object'),
  constraint questionnaire_responses_source_valid
    check (source in ('link', 'chat', 'email'))
);

comment on table public.questionnaire_responses is
  'One submission of a questionnaire. answers is keyed by question id; questions_snapshot keeps the questions as answered so later edits never re-label old answers.';

create index if not exists questionnaire_responses_questionnaire_idx
  on public.questionnaire_responses (questionnaire_id, submitted_at desc);

create index if not exists questionnaire_responses_team_idx
  on public.questionnaire_responses (team_id, submitted_at desc);

-- ---------- updated_at trigger ----------------------------------------------
create or replace trigger questionnaires_set_updated_at
  before update on public.questionnaires
  for each row execute function public.set_updated_at();

-- ---------- Row level security ----------------------------------------------
-- Every read and write goes through the dashboard's server-side database
-- connection. RLS on with no policies keeps both tables off the public
-- PostgREST API, where the anon key could otherwise read every answer.
alter table public.questionnaires enable row level security;
alter table public.questionnaire_responses enable row level security;
