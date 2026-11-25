-- Index behind the anonymous returning-visitor contact reunion.
--
-- conversations.visitor_id is the widget's persistent per-browser id. A NEW
-- conversation starts with contact_id NULL, so a returning anonymous visitor
-- used to arrive as a stranger: the "already on file" prompt section came back
-- empty and the AI asked for name/email/phone again from scratch. Worse, a
-- customer who then gave only a phone number got a DUPLICATE contact row —
-- uq_contacts_team_email cannot match on phone, and there is no unique index
-- on phone to catch it.
--
-- utils/contact-capture.ts (findContactIdByVisitorHistory) now closes that gap
-- by asking "which contact did this browser use last time?":
--
--   SELECT contact_id FROM conversations
--    WHERE team_id = $1 AND visitor_id = $2 AND contact_id IS NOT NULL
--    ORDER BY created_at DESC LIMIT 1
--
-- That query runs on the message path, so it needs an index rather than a scan
-- that grows with every conversation the tenant has ever had.
--
-- Partial on `contact_id IS NOT NULL` because the lookup only ever wants rows
-- that HAVE a contact — which is the minority (18 of 96 rows in staging today),
-- so the index stays a fraction of the table. created_at DESC is included so
-- the ORDER BY ... LIMIT 1 is served by the index, not a sort.
--
-- DEPLOY ORDERING: this lands BEFORE (or with) the worker build that queries
-- it. An older worker never runs the query; a newer one without the index is
-- correct but does a sequential scan per message.
--
-- Plain CREATE INDEX, not CONCURRENTLY: the CLI wraps each migration in a
-- transaction, and CONCURRENTLY cannot run inside one. The table is small in
-- every environment today, so the brief write lock is a non-event. If
-- conversations is ever large when this runs somewhere new, build it by hand
-- CONCURRENTLY off-peak first — the IF NOT EXISTS below then no-ops.

create index if not exists idx_conversations_team_visitor_contact
  on public.conversations (team_id, visitor_id, created_at desc)
  where contact_id is not null;

comment on index public.idx_conversations_team_visitor_contact is
  'Returning-visitor contact reunion: newest prior conversation for (team_id, visitor_id) that already has a contact.';
