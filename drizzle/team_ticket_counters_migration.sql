-- ReplyCleverly — team_ticket_counters (per-team atomic ticket numbering)
-- Replaces the old reference generation (random codes for manual tickets,
-- racy count()-based numbering for AI escalations) with a single data-driven
-- counter. The row is seeded from the configured start number on the first
-- claim; once it exists, numbering has started and the start value is locked.

CREATE OR REPLACE FUNCTION public.set_updated_at()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$$;

CREATE TABLE IF NOT EXISTS public.team_ticket_counters (
  team_id     uuid PRIMARY KEY REFERENCES public.teams(id) ON DELETE CASCADE,
  next_number int8 NOT NULL DEFAULT 1,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz
);

DROP TRIGGER IF EXISTS trg_team_ticket_counters_set_updated_at
  ON public.team_ticket_counters;
CREATE TRIGGER trg_team_ticket_counters_set_updated_at
  BEFORE UPDATE ON public.team_ticket_counters
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

ALTER TABLE public.team_ticket_counters ENABLE ROW LEVEL SECURITY;

-- Seed counters for teams that already have tickets so numbering continues
-- exactly where the old count-based escalation logic left off:
-- next = configured start (default 1000) + existing ticket count.
INSERT INTO public.team_ticket_counters (team_id, next_number)
SELECT
  t.id,
  COALESCE(
    NULLIF(t.customer_service_config->'general'->>'ticketStart', ''),
    '1000'
  )::bigint + COUNT(k.id)
FROM public.teams t
JOIN public.tickets k ON k.team_id = t.id
GROUP BY t.id, t.customer_service_config
ON CONFLICT (team_id) DO NOTHING;

-- All reference generation goes through the atomic counter, so uniqueness is
-- also enforced at the DB level. Applied after the tickets table was emptied
-- of legacy (random-reference) rows; partial because reference is nullable.
-- The stale counters seeded above were removed at the same time so each
-- team's first new ticket re-seeds from its configured start.
CREATE UNIQUE INDEX IF NOT EXISTS uq_tickets_team_reference
  ON public.tickets(team_id, reference)
  WHERE reference IS NOT NULL;
