-- Index behind the Message Feedback report (/dashboard/reports/feedback).
--
-- messages.rating is the customer's like/dislike on an AI reply in the widget
-- (1 / -1, NULL when not rated). The report groups those rows per team:
--
--   SELECT c.channel, m.rating, count(*)
--     FROM messages m JOIN conversations c ON c.id = m.conversation_id
--    WHERE c.team_id = $1 AND m.rating IN (1, -1)
--    GROUP BY c.channel, m.rating
--
-- and lists the most recent rating = -1 replies. messages only had
-- idx_messages_conversation_id, so without this the rated-message filter is a
-- sequential scan over every message the tenant has ever exchanged.
--
-- Partial on `rating IS NOT NULL`: rated replies are a small minority (the
-- widget's feedback buttons are off by default), so the index stays tiny
-- regardless of how big messages gets. created_at DESC serves the
-- "recent unhelpful" ORDER BY ... LIMIT without a sort.
--
-- DEPLOY ORDERING: nothing depends on it — the report is correct without the
-- index, just slower — so this can land before or after the dashboard build.
--
-- Plain CREATE INDEX, not CONCURRENTLY: the CLI wraps each migration in a
-- transaction, and CONCURRENTLY cannot run inside one. If messages is large
-- when this first runs in an environment, build it by hand CONCURRENTLY
-- off-peak first — the IF NOT EXISTS below then no-ops.

create index if not exists idx_messages_rated
  on public.messages (conversation_id, rating, created_at desc)
  where rating is not null;

comment on index public.idx_messages_rated is
  'Message Feedback report: per-message like/dislike (messages.rating) lookups, newest first.';
