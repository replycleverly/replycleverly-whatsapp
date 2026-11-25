-- Invoices: settlement audit columns.
--
-- Invoices are always displayed to the tenant in USD; SkipCash settles in QAR.
-- These columns record what the gateway actually charged — for reconciliation
-- against SkipCash settlement reports only, never shown to the end user:
--   conversion_rate  USD→QAR rate used for the charge (pegged 3.64).
--   charged_amount   Amount the gateway settled, in charged_currency.
--   charged_currency Settlement currency (QAR for SkipCash).
--
-- Also relabels legacy QAR-era invoices: their stored totals were the USD
-- catalog price points (the old code passed them to SkipCash unconverted), so
-- currency = 'USD' is the accurate label; the actual gateway charge for those
-- rows was that same number in QAR (conversion_rate 1), preserved into the
-- audit columns before relabeling.
--
-- Idempotent: safe to re-run.

alter table public.invoices
  add column if not exists conversion_rate numeric(20, 4) not null default 1,
  add column if not exists charged_amount numeric(20, 4),
  add column if not exists charged_currency text;

comment on column public.invoices.conversion_rate is
  'USD→settlement-currency rate used for this charge. Audit only; invoices display in USD.';
comment on column public.invoices.charged_amount is
  'Amount the payment gateway actually charged, in charged_currency. Audit only.';
comment on column public.invoices.charged_currency is
  'Currency the gateway settled in (QAR for SkipCash). Audit only; invoices display in USD.';

-- Legacy QAR-era rows: preserve the real gateway charge into the audit
-- columns, then relabel the invoice itself as USD (the amounts were USD
-- catalog price points all along).
update public.invoices
set charged_amount   = total,
    charged_currency = 'QAR',
    conversion_rate  = 1,
    currency         = 'USD'
where currency = 'QAR'
  and charged_currency is null;
