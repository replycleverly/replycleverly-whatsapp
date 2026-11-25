-- ReplyCleverly — generalizes organization_subscriptions from plan-only to
-- all Stripe subscription kinds (plan, credit_booster, extra_business,
-- whitelabel). `kind` discriminates the row; only the columns relevant to
-- that kind are populated: plan_id for "plan", tier for "credit_booster",
-- team_id for "whitelabel" (scoped to one business). extra_business needs
-- none of those. See lib/db/schema.ts and app/api/stripe/webhook.
--
-- extra_business_subscriptions (the counter idempotency ledger) is
-- unchanged — organizations.extraBusinesses is still driven by it; this
-- table adds status/period history alongside it, not a replacement.
--
-- Table was confirmed empty at migration time, so no backfill needed for the
-- new NOT NULL `kind` column.
ALTER TABLE public.organization_subscriptions
  ADD COLUMN IF NOT EXISTS kind text NOT NULL DEFAULT 'plan',
  ADD COLUMN IF NOT EXISTS tier text,
  ADD COLUMN IF NOT EXISTS team_id uuid REFERENCES public.teams(id) ON DELETE CASCADE;

ALTER TABLE public.organization_subscriptions
  ALTER COLUMN kind DROP DEFAULT;

ALTER TABLE public.organization_subscriptions
  ALTER COLUMN plan_id DROP NOT NULL;
