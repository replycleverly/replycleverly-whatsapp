-- Adds OFFLINE to agent_availability_status_enum.
--
-- Presence gains a third declared state so agents can distinguish a short
-- break from having left the workspace with the dashboard still open:
--   AVAILABLE — routable; the only value the chat worker assigns on
--   AWAY      — stepped away for a break, back shortly
--   OFFLINE   — done at the desk; dashboard may still be open
-- (BUSY predates this and is unused by the dashboard; both it and AWAY have
-- always read as "Away" in the UI.)
--
-- Only AVAILABLE is routable, so OFFLINE needs no change to the assignment
-- SQL in the dashboard or workers/rc-widget-websocket — it is non-routable by
-- virtue of not being AVAILABLE.
--
-- DEPLOY ORDERING: this lands BEFORE the dashboard build that can write
-- OFFLINE. Writing a value the type does not yet have is a 22P02 at runtime.
-- Old builds are unaffected: they never write it, and they render it through
-- the same "not AVAILABLE" branch that already handles AWAY.
--
-- Idempotent via IF NOT EXISTS. ALTER TYPE ... ADD VALUE is permitted inside
-- a transaction on PG 12+ (the CLI wraps every migration in one) as long as
-- the new value is not USED in the same transaction — this file only adds it.

alter type public.agent_availability_status_enum
  add value if not exists 'OFFLINE';
