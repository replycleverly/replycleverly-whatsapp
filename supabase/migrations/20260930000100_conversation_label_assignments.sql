-- Conversation ↔ label junction table.
--
-- WHY
-- Applied labels used to live only as a uuid array inside
-- conversations.metadata.labels. That cannot be indexed by label, so anything
-- that asks "which conversations carry label X" (the Labels report, a label
-- filter, group routing at scale) had to load every conversation and unpack the
-- JSON in application code. One row per (conversation, label) turns that into an
-- indexed join and gives each application a place for its own facts — here,
-- whether the AI or a person applied it.
--
-- SOURCE OF TRUTH
-- This table. Writers (dashboard lib/labels/actions.ts, lib/ai/labels.ts, the
-- chat worker's utils/ai-labelling-runner.ts) insert rows here and soft-remove them (see below).
-- conversations.metadata.labels is kept as a read-only MIRROR by the trigger
-- below, rebuilt from this table on every insert/delete, so every reader that
-- has not moved yet (conversation list chips, group routing in both the
-- dashboard and the worker) keeps working unchanged. Do not write
-- metadata.labels directly any more. The mirror can be dropped once those
-- readers read this table.
--
-- DEPLOY ORDERING
-- This migration lands BEFORE the dashboard and worker code that writes to the
-- table. The backfill is idempotent (ON CONFLICT DO NOTHING): if old code
-- applied labels between this migration and the code deploy, re-run the INSERT
-- ... SELECT below by hand and nothing already copied is touched.
--
-- REMOVAL IS A SOFT DELETE
-- Taking a label off a conversation sets removed_at (and removed_by) instead of
-- deleting the row. A removed row is a tombstone: it is not "applied" (the
-- mirror array and every report skip it) but it stays so the AI can see a
-- person took the label off and does not put it straight back. A person
-- re-applying the label clears the tombstone. Readers of "what is applied" MUST
-- filter removed_at IS NULL; the AI's "already settled" check must not.
--
-- Soft-deleted labels (conversation_labels.is_deleted) keep their rows here, as
-- they kept their ids in the array; readers join to the label and filter on
-- is_deleted. Hard deletes of a label or conversation cascade.

create table if not exists public.conversation_label_assignments (
  id               uuid primary key default public.uuid_generate_v7(),
  conversation_id  uuid not null references public.conversations(id) on delete cascade,
  label_id         uuid not null references public.conversation_labels(id) on delete cascade,
  -- Denormalised from the conversation so per-team reports filter and group on
  -- this table alone. Kept honest by the writers, which only ever pair a label
  -- and a conversation of the same team.
  team_id          uuid not null references public.teams(id) on delete cascade,
  -- true when the AI applied it, false for a person (or a backfilled row, whose
  -- origin the old array never recorded).
  applied_by_ai    boolean not null default false,
  applied_by       uuid references public.user_profile(id) on delete set null,
  created_at       timestamptz not null default now(),
  -- NULL = applied. Set = a person removed it (tombstone, see header).
  removed_at       timestamptz,
  removed_by       uuid references public.user_profile(id) on delete set null,

  constraint conversation_label_assignments_unique unique (conversation_id, label_id)
);

comment on table public.conversation_label_assignments is
  'Which labels are applied to which conversation. Source of truth for applied labels; conversations.metadata.labels is a trigger-maintained mirror of it. One row per (conversation, label).';
comment on column public.conversation_label_assignments.removed_at is
  'NULL = the label is applied. Set = a person removed it; the row is kept as a tombstone so the AI does not re-apply it. Re-applying by a person clears it (and removed_by).';
comment on column public.conversation_label_assignments.applied_by_ai is
  'true = applied by the AI runtime (chat worker); false = applied by a person, or backfilled from the old metadata array (origin unknown).';

-- "Which conversations carry label X" within a team — the Labels report and any
-- label filter. Partial on applied rows: tombstones are never what those ask
-- for. The unique constraint already covers conversation → labels.
create index if not exists idx_conversation_label_assignments_team_label
  on public.conversation_label_assignments (team_id, label_id)
  where removed_at is null;
create index if not exists idx_conversation_label_assignments_label
  on public.conversation_label_assignments (label_id);

alter table public.conversation_label_assignments enable row level security;

-- ---------- Backfill from metadata.labels ------------------------------------
-- Joined on the TEXT form of the id so a malformed array entry can never raise a
-- uuid cast error, and on team so a stray id from another team is not adopted.
-- Runs before the mirror trigger exists, so it cannot rewrite the arrays it reads.
insert into public.conversation_label_assignments (conversation_id, label_id, team_id)
select c.id, l.id, c.team_id
from public.conversations c
cross join lateral jsonb_array_elements_text(
  case when jsonb_typeof(c.metadata->'labels') = 'array' then c.metadata->'labels' else '[]'::jsonb end
) as e(label_id)
join public.conversation_labels l
  on l.id::text = e.label_id
 and l.team_id = c.team_id
on conflict (conversation_id, label_id) do nothing;

-- ---------- Mirror: rebuild metadata.labels from the applied rows -------------
create or replace function public.sync_conversation_labels_metadata()
returns trigger
language plpgsql
set search_path = public
as $$
declare
  v_conversation_id uuid := coalesce(new.conversation_id, old.conversation_id);
begin
  -- No updated_at bump: applying a label is not conversation activity, and the
  -- Unassigned tab orders on it.
  update public.conversations c
     set metadata = jsonb_set(
           coalesce(c.metadata, '{}'::jsonb),
           '{labels}',
           coalesce(
             (select jsonb_agg(a.label_id order by a.created_at, a.id)
                from public.conversation_label_assignments a
               where a.conversation_id = v_conversation_id
                 and a.removed_at is null),
             '[]'::jsonb
           ),
           true
         )
   where c.id = v_conversation_id;
  return null;
end;
$$;

comment on function public.sync_conversation_labels_metadata() is
  'Keeps conversations.metadata.labels (a uuid array) equal to the conversation''s rows in conversation_label_assignments, for readers that still read the array.';

create or replace trigger sync_conversation_labels_metadata
  after insert or delete or update of removed_at on public.conversation_label_assignments
  for each row execute function public.sync_conversation_labels_metadata();
