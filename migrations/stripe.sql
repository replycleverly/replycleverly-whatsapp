-- Stripe-hosted Checkout integration: schema additions.
--
-- Run this manually in the Supabase SQL editor. It is idempotent
-- (IF NOT EXISTS), so re-running it is safe.
--
-- Adds:
--   organizations.stripe_customer_id      — Stripe Customer id for the org
--   organizations.stripe_subscription_id  — active Stripe Subscription id
--   teams.branding_removed                — true after the one-time branding
--                                           add-on is purchased for the business

ALTER TABLE public.organizations
  ADD COLUMN IF NOT EXISTS stripe_customer_id text;

ALTER TABLE public.organizations
  ADD COLUMN IF NOT EXISTS stripe_subscription_id text;

ALTER TABLE public.teams
  ADD COLUMN IF NOT EXISTS branding_removed boolean NOT NULL DEFAULT false;
