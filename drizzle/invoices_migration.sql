-- Invoices: customer-facing invoice records issued on every successful payment.
--
-- SkipCash has no invoice API, so the dashboard issues and stores its own
-- invoices — one per successful charge (first subscription payment confirmed
-- via the SkipCash webhook, and each recurring MIT charge from the billing
-- cron worker). Amounts/line-items/bill-to are snapshotted so re-pricing a plan
-- never mutates a past invoice.
--
-- Run this manually in the Supabase SQL editor. Idempotent (IF NOT EXISTS).

-- Atomic, gap-tolerant invoice numbers (INV-000001, INV-000002, ...).
CREATE SEQUENCE IF NOT EXISTS public.invoice_number_seq;

CREATE TABLE IF NOT EXISTS public.invoices (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id              uuid NOT NULL REFERENCES public.organizations (id) ON DELETE CASCADE,
  invoice_number      text NOT NULL,
  kind                text NOT NULL DEFAULT 'plan',
  plan_id             text REFERENCES public.pricing_plans (id) ON DELETE SET NULL,
  subscription_id     text,
  skipcash_payment_id text,
  transaction_id      text,
  status              public.payment_status_enum NOT NULL DEFAULT 'PAID',
  currency            text NOT NULL DEFAULT 'USD',
  subtotal            numeric(20, 4) NOT NULL DEFAULT 0,
  discount            numeric(20, 4) NOT NULL DEFAULT 0,
  total               numeric(20, 4) NOT NULL DEFAULT 0,
  line_items          jsonb NOT NULL DEFAULT '[]'::jsonb,
  bill_to             jsonb,
  period_start        date,
  period_end          date,
  card_brand          text,
  card_last4          text,
  issued_at           timestamptz NOT NULL DEFAULT now(),
  created_at          timestamptz NOT NULL DEFAULT now()
);

-- Human-facing number is unique.
CREATE UNIQUE INDEX IF NOT EXISTS invoices_invoice_number_key
  ON public.invoices (invoice_number);

-- One invoice per SkipCash payment (idempotent webhook re-delivery). Postgres
-- permits multiple NULLs, so manual/adjustment invoices are unaffected.
CREATE UNIQUE INDEX IF NOT EXISTS invoices_skipcash_payment_id_key
  ON public.invoices (skipcash_payment_id);

-- Billing-history listing, newest first per org.
CREATE INDEX IF NOT EXISTS idx_invoices_org_issued_at
  ON public.invoices (org_id, issued_at);
