-- Per-org plan offers: lets staff make one specific (usually custom / enterprise)
-- plan checkout-able for ONE organization.
--
-- Who can check a plan out is now data, not a hard-coded list:
--   * a plan anyone can buy:   pricing_plans.is_active AND is_visible_to_public
--                              AND NOT is_custom_pricing
--   * a plan offered to an org: an open row in this table for (org, plan, interval)
-- Either way the plan still needs an active plan_pricing row with a price > 0 —
-- that row is what SkipCash is actually charged.
--
-- Ownership (same two-flag split as teams / knowledge chunks):
--   * the ADMIN app writes the offer and may cancel it   (cancelled_at)
--   * the DASHBOARD reads it and marks it used at activation (redeemed_at,
--     redeemed_subscription_id) — the admin app never writes those
-- `metadata` is an audit trail of WHO acted and from WHERE, one key per stage so
-- the two apps never overwrite each other (each merges only its own key):
--   created   admin app      the staff member's request when the offer was made
--   checkout  dashboard      the org user's request when they last started paying
--   redeemed  dashboard      copied from `checkout` when the plan was bought
-- Each is { at, ip, website, device, userAgent, country, city }. `redeemed`
-- records the paying user's request, not the payment gateway's webhook call.
-- Personal data (IP, user agent): read it for support / fraud review only.
--
-- An offer is "open" while cancelled_at IS NULL AND redeemed_at IS NULL AND
-- (expires_at IS NULL OR expires_at > now()). Offers are one-time: once the
-- plan is bought the offer is spent, so winning the plan back later needs a
-- fresh offer.
--
-- Deploy ordering: apply BEFORE the dashboard build that reads the table and
-- BEFORE the admin app build that writes it. Nothing reads it until then.

CREATE TABLE IF NOT EXISTS public.org_plan_offers (
  id uuid PRIMARY KEY DEFAULT public.uuid_generate_v7(),
  org_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  plan_id text NOT NULL REFERENCES public.pricing_plans(id) ON DELETE CASCADE,
  billing_interval text NOT NULL,
  note text,
  expires_at timestamptz,
  -- admin_users.auth_id of the staff member who made the offer. Unconstrained:
  -- admin_users belongs to the admin app.
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  -- Admin-owned.
  cancelled_at timestamptz,
  -- Dashboard-owned.
  redeemed_at timestamptz,
  redeemed_subscription_id text,
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  CONSTRAINT org_plan_offers_interval_check
    CHECK (billing_interval IN ('monthly', 'yearly'))
);

-- One open offer per (org, plan, interval): a second one would be ambiguous.
CREATE UNIQUE INDEX IF NOT EXISTS org_plan_offers_open_key
  ON public.org_plan_offers (org_id, plan_id, billing_interval)
  WHERE cancelled_at IS NULL AND redeemed_at IS NULL;

CREATE INDEX IF NOT EXISTS org_plan_offers_org_idx
  ON public.org_plan_offers (org_id, created_at DESC);

-- For a database that ran an earlier version of this file without `metadata`.
ALTER TABLE public.org_plan_offers
  ADD COLUMN IF NOT EXISTS metadata jsonb NOT NULL DEFAULT '{}'::jsonb;

ALTER TABLE public.org_plan_offers ENABLE ROW LEVEL SECURITY;

COMMENT ON TABLE public.org_plan_offers IS
  'Plan made checkout-able for one org by staff (enterprise / custom plans). Admin app writes the offer and cancelled_at; the dashboard writes redeemed_at / redeemed_subscription_id when the plan is bought.';
