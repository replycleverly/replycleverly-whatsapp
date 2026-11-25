-- Billing company name for invoices (Settings → Billing → Invoice address).
--
-- Extends organizations_billing_address.sql / _full.sql. The billing form now
-- collects "Company Name" separately from the org's display name; invoices
-- snapshot it into invoices.bill_to.organization (falling back to
-- organizations.name when unset, preserving old behaviour).

alter table public.organizations
  add column if not exists billing_company text;

comment on column public.organizations.billing_company is
  'Company name shown on invoices (bill_to.organization). Editable from Settings → Billing; falls back to organizations.name when null.';
