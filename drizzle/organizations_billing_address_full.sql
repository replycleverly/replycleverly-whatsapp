-- Organizations: full billing address (city/state/country/postal code).
--
-- Extends organizations_billing_address.sql (address1/address2). SkipCash
-- REQUIRES Street/City/State/Country/PostalCode on create-payment for US, UK,
-- and Canada cards, so the billing form collects the full set and the payment
-- request forwards it (signed per the integration sample's field order).
-- Snapshotted into invoices.bill_to at issue time like the other fields.
--
-- Idempotent: safe to re-run.

alter table public.organizations
  add column if not exists billing_city text,
  add column if not exists billing_state text,
  add column if not exists billing_country text,
  add column if not exists billing_postal_code text;

comment on column public.organizations.billing_city is
  'Billing address city. Required by SkipCash for US/UK/CA cards.';
comment on column public.organizations.billing_state is
  'Billing address state/province. Required by SkipCash for US/UK/CA cards.';
comment on column public.organizations.billing_country is
  'Billing address country (ISO 3166-1 alpha-2). Required by SkipCash for US/UK/CA cards.';
comment on column public.organizations.billing_postal_code is
  'Billing address postal/ZIP code. Required by SkipCash for US/UK/CA cards.';
