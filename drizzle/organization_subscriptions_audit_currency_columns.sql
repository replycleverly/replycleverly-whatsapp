-- organization_subscriptions (+ other_subscriptions): settlement audit columns.
--
-- Mirrors invoices_audit_currency_columns.sql: `currency`/`amount` are the
-- tenant-facing USD record; SkipCash settles in QAR. The audit columns record
-- what the gateway actually charged (last successful charge), for
-- reconciliation only — never shown to the end user:
--   charged_amount   Amount the gateway settled, in charged_currency.
--   charged_currency Settlement currency (QAR for SkipCash, USD for legacy Stripe).
-- (conversion_rate already exists on both tables.)
--
-- Backfills:
--  1. QAR-era SkipCash rows (currency = 'QAR'): the stored amount was the USD
--     catalog price point charged unconverted as QAR — preserve that charge
--     into the audit columns (rate 1), then relabel the row as USD.
--  2. Stripe-era rows (subscription_id like 'sub_%'): genuinely charged in
--     the row currency (USD) — copy amount/currency into the audit columns.
--
-- Idempotent: safe to re-run.

alter table public.organization_subscriptions
  add column if not exists charged_amount numeric(20, 4),
  add column if not exists charged_currency text;

alter table public.other_subscriptions
  add column if not exists charged_amount numeric(20, 4),
  add column if not exists charged_currency text;

comment on column public.organization_subscriptions.charged_amount is
  'Amount the payment gateway actually charged (last successful charge), in charged_currency. Audit only; tenant-facing amounts are USD.';
comment on column public.organization_subscriptions.charged_currency is
  'Currency the gateway settled in (QAR for SkipCash). Audit only; tenant-facing amounts are USD.';
comment on column public.other_subscriptions.charged_amount is
  'Amount the payment gateway actually charged (last successful charge), in charged_currency. Audit only; tenant-facing amounts are USD.';
comment on column public.other_subscriptions.charged_currency is
  'Currency the gateway settled in (QAR for SkipCash). Audit only; tenant-facing amounts are USD.';

-- 1. Legacy QAR-era SkipCash rows → preserve real charge, relabel as USD.
update public.organization_subscriptions
set charged_amount   = amount,
    charged_currency = 'QAR',
    conversion_rate  = 1,
    currency         = 'USD'
where currency = 'QAR'
  and charged_currency is null;

update public.other_subscriptions
set charged_amount   = amount,
    charged_currency = 'QAR',
    conversion_rate  = 1,
    currency         = 'USD'
where currency = 'QAR'
  and charged_currency is null;

-- 2. Stripe-era rows: charged in the recorded (USD) currency as-is.
update public.organization_subscriptions
set charged_amount   = amount,
    charged_currency = upper(currency)
where subscription_id like 'sub_%'
  and charged_currency is null;
