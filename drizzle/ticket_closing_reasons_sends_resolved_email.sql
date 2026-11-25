-- Per-reason flag: when a ticket is closed with this reason, auto-send the
-- customer the "Ticket Resolved" email (only when that Customer Service email
-- template is enabled and the business has SMTP configured).
--
-- Idempotent — safe to run more than once.

ALTER TABLE public.ticket_closing_reasons
  ADD COLUMN IF NOT EXISTS sends_resolved_email boolean NOT NULL DEFAULT false;

-- Sensible default: the seeded "Resolved" reason notifies the customer on
-- close. Other seeded reasons (Duplicate, No response, Spam / Not relevant,
-- Other) stay silent until a business opts them in.
UPDATE public.ticket_closing_reasons
   SET sends_resolved_email = true
 WHERE lower(label) = 'resolved'
   AND is_deleted = false;
