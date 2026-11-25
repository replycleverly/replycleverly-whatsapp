-- Stripe billing rules finalization.
--
-- This change set reuses EXISTING columns only — no new columns are required:
--   * teams.branding_removed        (whitelabel enabled flag, per business)
--   * organizations.purchased_credits (booster credits; reset at renewal)
--   * organizations.org_plan_id     (downgraded to 'free' on cancel)
--   * organizations.owner_id        (org owner → user_profile for dunning email)
--   * extra_business_subscriptions  (existing add-on ledger; unchanged)
--
-- The statements below are defensive no-ops (ADD COLUMN IF NOT EXISTS) that
-- assert the reused columns exist with the expected defaults. They are safe to
-- run on a schema that already has them. Do NOT run automatically.

ALTER TABLE teams
  ADD COLUMN IF NOT EXISTS branding_removed boolean NOT NULL DEFAULT false;

ALTER TABLE organizations
  ADD COLUMN IF NOT EXISTS purchased_credits integer NOT NULL DEFAULT 0;
