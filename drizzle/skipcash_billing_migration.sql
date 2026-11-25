-- SkipCash billing migration (Stripe → SkipCash MIT).
--
-- 1. organizations: saved-card-on-file (MIT token + display meta) and the
--    billing contact SkipCash requires on every payment payload.
-- 2. organization_subscriptions: the recurring-billing schedule the daily cron
--    drives (SkipCash has no native subscriptions — we schedule MIT charges
--    ourselves). Yearly interval = 12 months' price for 14 months of service.
-- 3. invoices (+ invoice_number_seq): our own invoice records — SkipCash has
--    no invoice API. Defined in lib/db/schema.ts since the SkipCash groundwork
--    landed but never migrated; created here.
--
-- Idempotent: safe to re-run.

alter table public.organizations
  add column if not exists skipcash_token_id text,
  add column if not exists card_brand text,
  add column if not exists card_last4 text,
  add column if not exists billing_first_name text,
  add column if not exists billing_last_name text,
  add column if not exists billing_phone text,
  add column if not exists billing_email text;

comment on column public.organizations.skipcash_token_id is
  'SkipCash MIT saved-card token from the first hosted payment; used for every recurring charge.';

alter table public.organization_subscriptions
  add column if not exists billing_interval text not null default 'monthly',
  add column if not exists next_charge_at date,
  add column if not exists failed_attempts smallint not null default 0,
  add column if not exists pending_plan_id text references public.pricing_plans(id) on delete set null,
  add column if not exists cancel_at_period_end boolean not null default false;

comment on column public.organization_subscriptions.billing_interval is
  '"monthly" | "yearly". Yearly charges the 12-month price and grants 14 months of service.';
comment on column public.organization_subscriptions.next_charge_at is
  'Next date the billing cron charges this subscription via SkipCash MIT; null for one-time kinds.';
comment on column public.organization_subscriptions.pending_plan_id is
  'Plan downgrades take effect at the next renewal: the cron switches plan_id to this before charging.';

create index if not exists idx_org_subscriptions_next_charge_at
  on public.organization_subscriptions (next_charge_at)
  where subscription_status = 'ACTIVE' and next_charge_at is not null;

-- Customer-facing invoices, one row per successful charge (see
-- lib/billing/invoices.ts). skipcash_payment_id's unique index is the
-- idempotency gate for all billing side effects.

create sequence if not exists public.invoice_number_seq;

create table if not exists public.invoices (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations(id) on delete cascade,
  invoice_number text not null,
  kind text not null default 'plan',
  plan_id text references public.pricing_plans(id) on delete set null,
  subscription_id text,
  skipcash_payment_id text,
  transaction_id text,
  status public.payment_status_enum not null default 'PAID',
  currency text not null default 'USD',
  subtotal numeric(20,4) not null default 0,
  discount numeric(20,4) not null default 0,
  total numeric(20,4) not null default 0,
  line_items jsonb not null default '[]'::jsonb,
  bill_to jsonb,
  period_start date,
  period_end date,
  card_brand text,
  card_last4 text,
  issued_at timestamptz not null default now(),
  created_at timestamptz not null default now()
);

create unique index if not exists invoices_invoice_number_key
  on public.invoices (invoice_number);
-- Postgres allows multiple NULLs under a UNIQUE index, so manual/adjustment
-- invoices (no payment id) are unaffected.
create unique index if not exists invoices_skipcash_payment_id_key
  on public.invoices (skipcash_payment_id);
create index if not exists idx_invoices_org_issued_at
  on public.invoices (org_id, issued_at);

comment on table public.invoices is
  'Invoices issued by the app on every successful SkipCash payment (SkipCash has no invoice API). Amounts/line items are snapshots.';
