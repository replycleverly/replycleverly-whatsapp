-- ReplyCleverly — ticket_closing_reasons (per-team customizable closing reasons)
-- Replaces the old hardcoded ["Resolved","Duplicate","No response",
-- "Spam / Not relevant","Other"] list with a per-team editable table.
CREATE TABLE IF NOT EXISTS public.ticket_closing_reasons (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  team_id     uuid NOT NULL REFERENCES public.teams(id) ON DELETE CASCADE,
  label       text NOT NULL,
  is_active   boolean NOT NULL DEFAULT true,
  is_deleted  boolean NOT NULL DEFAULT false,
  created_at  timestamptz NOT NULL DEFAULT now(),
  created_by  uuid REFERENCES public.user_profile(id) ON DELETE SET NULL,
  updated_at  timestamptz
);
CREATE INDEX IF NOT EXISTS idx_ticket_closing_reasons_team
  ON public.ticket_closing_reasons(team_id);
CREATE UNIQUE INDEX IF NOT EXISTS uq_ticket_closing_reasons_team_label
  ON public.ticket_closing_reasons(team_id, label) WHERE is_deleted = false;

-- Seed every existing team with the previous static defaults so the
-- close-ticket dropdown is never empty.
INSERT INTO public.ticket_closing_reasons (team_id, label)
SELECT t.id, d.label
FROM public.teams t
CROSS JOIN (VALUES
  ('Resolved'),
  ('Duplicate'),
  ('No response'),
  ('Spam / Not relevant'),
  ('Other')
) AS d(label)
ON CONFLICT DO NOTHING;

-- Give tickets a real FK reference to the closing reason (was free text in
-- ticket.metadata.closingReason only).
ALTER TABLE public.tickets
  ADD COLUMN IF NOT EXISTS closing_reason_id uuid
    REFERENCES public.ticket_closing_reasons(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS idx_tickets_closing_reason_id
  ON public.tickets(closing_reason_id);

-- Backfill already-closed tickets by matching their stored reason text
-- against the newly seeded rows for the same team.
UPDATE public.tickets t
SET closing_reason_id = r.id
FROM public.ticket_closing_reasons r
WHERE r.team_id = t.team_id
  AND r.is_deleted = false
  AND lower(r.label) = lower(t.metadata->>'closingReason')
  AND t.closing_reason_id IS NULL
  AND t.metadata->>'closingReason' IS NOT NULL;
