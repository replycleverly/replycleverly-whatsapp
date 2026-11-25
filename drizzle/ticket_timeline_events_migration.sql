-- ReplyCleverly — ticket_timeline_events (append-only audit trail per ticket)
-- Captures created/status/priority/assignment/comment/closed events, plus the
-- request's IP address and user agent when available.
CREATE TABLE IF NOT EXISTS public.ticket_timeline_events (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  ticket_id   uuid NOT NULL REFERENCES public.tickets(id) ON DELETE CASCADE,
  team_id     uuid NOT NULL REFERENCES public.teams(id) ON DELETE CASCADE,
  event_type  text NOT NULL, -- created | status_changed | priority_changed | assigned | comment_added | closed | reopened | deleted
  actor_id    uuid REFERENCES public.user_profile(id) ON DELETE SET NULL,
  actor_type  text NOT NULL DEFAULT 'agent', -- agent | system | customer | ai
  description text NOT NULL,
  metadata    jsonb NOT NULL DEFAULT '{}'::jsonb,
  ip_address  text,
  user_agent  text,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_ticket_timeline_events_ticket_id
  ON public.ticket_timeline_events(ticket_id, created_at);
CREATE INDEX IF NOT EXISTS idx_ticket_timeline_events_team_id
  ON public.ticket_timeline_events(team_id);
