-- Ticket-creation switches — turn NEW tickets on/off per business and platform-wide.
--
-- WHAT THIS IS
-- The ticket twin of the booking gate (20260920000000_booking_foundation.sql):
--
--   teams.is_tickets_enabled   this business. When false, nothing opens a NEW
--                              ticket for it — not an agent's "New ticket", not
--                              the AI/queue paths in workers/rc-widget-websocket
--                              (no-agents, wait timeout, complaint, fallback).
--   app_config tickets.enabled every business at once (operator kill switch).
--
-- BOTH must be true to open a ticket (lib/tickets/eligibility.ts in the
-- dashboard, createSupportTicket in the widget worker). Existing tickets stay
-- visible and fully manageable — reply, resolve, close, comment — and the Help
-- Center's "Raise a ticket" to ReplyCleverly support is not gated.
--
-- DEFAULTS
-- teams.is_tickets_enabled defaults to TRUE, the opposite of is_booking_enabled:
-- ticketing already works for every business today, so this protects an
-- existing capability (like is_kb_upload_enabled) rather than opening a new one.
-- The app_config row is seeded at its current value (true).
--
-- DEPLOY ORDERING
-- Lands BEFORE the dashboard and widget-worker builds that read it. The new
-- column is NOT NULL DEFAULT true, so old builds keep working untouched.
--
-- Idempotent throughout.

alter table public.teams
  add column if not exists is_tickets_enabled boolean not null default true;

comment on column public.teams.is_tickets_enabled is
  'Per-business gate on creating NEW tickets. When false no ticket is opened for this business — agents cannot raise one and the AI/queue paths skip it, leaving the conversation with a human in the Unassigned queue. Existing tickets stay visible and manageable. Defaults to true (ticketing is an existing capability). Platform-wide equivalent: app_config key tickets.enabled. BOTH must be true to open a ticket (lib/tickets/eligibility.ts; createSupportTicket in workers/rc-widget-websocket).';

-- Seeded at its current value so an operator can find it. ON CONFLICT DO
-- NOTHING, never DO UPDATE: re-running this must not resurrect `true` over a
-- deliberate `false`.
insert into public.app_config (key, value, description)
values (
  'tickets.enabled',
  'true'::jsonb,
  'Platform-wide switch for ticket creation. Set to false to stop every business from opening NEW tickets at once (agent-created and AI/queue-created). Existing tickets stay readable and manageable. Per-business equivalent: teams.is_tickets_enabled.'
)
on conflict (key) do nothing;
