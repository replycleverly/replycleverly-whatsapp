-- Stripe add-ons: schema additions.
--
-- Run this manually in the Supabase SQL editor. It is idempotent
-- (IF NOT EXISTS), so re-running it is safe. Apply AFTER migrations/stripe.sql.
--
-- Adds:
--   organizations.purchased_credits     — AI credit-pack credits added on top
--                                         of the plan's pooled allowance
--   organizations.extra_businesses      — additional businesses purchased via
--                                         the recurring add-on ($25/mo each)
--   organizations.onboarding_purchased  — true once the one-time onboarding fee
--                                         has been paid
--   extra_business_subscriptions        — ledger mapping each additional-business
--                                         Stripe subscription to the org, so the
--                                         webhook counts each subscription exactly
--                                         once (idempotent bump / decrement)

ALTER TABLE public.organizations
  ADD COLUMN IF NOT EXISTS purchased_credits integer NOT NULL DEFAULT 0;

ALTER TABLE public.organizations
  ADD COLUMN IF NOT EXISTS extra_businesses integer NOT NULL DEFAULT 0;

ALTER TABLE public.organizations
  ADD COLUMN IF NOT EXISTS onboarding_purchased boolean NOT NULL DEFAULT false;

CREATE TABLE IF NOT EXISTS public.extra_business_subscriptions (
  subscription_id text PRIMARY KEY,
  org_id          uuid NOT NULL,
  created_at      timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_extra_business_subscriptions_org
  ON public.extra_business_subscriptions (org_id);
