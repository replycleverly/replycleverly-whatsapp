-- Data-driven billing grace period — failed renewal attempts before a downgrade.
--
-- WHAT THIS IS
-- The daily billing cron retries a failed renewal once a day and drops the
-- subscription (plan -> Free) after N consecutive failures. N was a code
-- constant (5). It is now data:
--
--   organizations.billing_grace_attempts  this organization. NULL = "use the
--                                         platform default" (every existing org).
--   app_config billing.grace_attempts     the platform default, seeded at 5.
--
-- The effective limit is org value -> app_config -> 5 (lib/billing/grace-attempts.ts).
-- Attempts run daily, so N attempts is roughly N-1 days of grace after the first
-- failure. The org value is WRITTEN ONLY by the admin panel (platform staff);
-- the dashboard reads it and offers customers no control over it.
--
-- DEPLOY ORDERING
-- Lands BEFORE the dashboard build that reads it. The column is nullable with no
-- default, so old builds keep working untouched.
--
-- Idempotent throughout.

alter table public.organizations
  add column if not exists billing_grace_attempts integer;

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'organizations_billing_grace_attempts_range'
  ) then
    alter table public.organizations
      add constraint organizations_billing_grace_attempts_range
      check (billing_grace_attempts is null or billing_grace_attempts between 1 and 30);
  end if;
end $$;

comment on column public.organizations.billing_grace_attempts is
  'Failed renewal attempts (one per day) before this organization''s subscription is dropped to Free. NULL = use the platform default (app_config billing.grace_attempts, 5). 1..30. Written only by the admin panel; the dashboard only reads it.';

-- Seeded at its current value so an operator can find it. ON CONFLICT DO
-- NOTHING: re-running must not reset a deliberate change.
insert into public.app_config (key, value, description)
values (
  'billing.grace_attempts',
  '5'::jsonb,
  'Platform default for failed renewal attempts (one per day) before a subscription is dropped to Free. A per-organization override lives on organizations.billing_grace_attempts. Whole number 1-30.'
)
on conflict (key) do nothing;
