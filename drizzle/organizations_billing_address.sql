-- Organizations: customer-entered billing address (Settings → Billing).
--
-- Snapshotted into invoices.bill_to (jsonb, alongside name/email/organization)
-- on every invoice issued, so past invoices keep the address that was current
-- when they were billed.
--
-- Idempotent: safe to re-run.

alter table public.organizations
  add column if not exists billing_address1 text,
  add column if not exists billing_address2 text;

comment on column public.organizations.billing_address1 is
  'Billing address line 1, entered by the customer. Snapshotted into invoices.bill_to at issue time.';
comment on column public.organizations.billing_address2 is
  'Billing address line 2 (optional). Snapshotted into invoices.bill_to at issue time.';
