-- Per-message thumbs up / down on the AI's replies (widget "was this helpful?").
--
-- One nullable column rather than a side table: the widget writes at most one
-- vote per bot message, and the message row already exists by then — ChatRoom
-- write-throughs each message to Postgres as it is sent
-- (workers/rc-widget-websocket/src/chat-room.ts → saveMessageToDo), with the
-- idle flush as the retry backstop. That flush upserts with
-- ignoreDuplicates, so it can never overwrite a rating captured in between.
--
--   NULL = not rated (also what a cleared vote goes back to)
--     1  = like
--    -1  = dislike
--
-- Safe to run more than once.
ALTER TABLE "public"."messages"
  ADD COLUMN IF NOT EXISTS "rating" smallint;

DO $$
BEGIN
  ALTER TABLE "public"."messages"
    ADD CONSTRAINT "messages_rating_check" CHECK ("rating" IN (-1, 1));
EXCEPTION
  WHEN duplicate_object THEN NULL;
END
$$;

COMMENT ON COLUMN "public"."messages"."rating" IS
  'Visitor feedback on a bot reply: 1 = like, -1 = dislike, NULL = not rated. Written by the widget worker (POST /widget/message-feedback); shown to agents in the inbox.';
