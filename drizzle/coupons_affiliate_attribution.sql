-- Affiliate attribution on coupons, and retire the dead Stripe mirror columns.
--
-- Affiliate codes are being folded into public.coupons rather than kept in the
-- separate affiliate."PromoCode" / affiliate."CampaignCode" tables. coupons already
-- covers every feature those had -- unique code, percent OR fixed-amount discount,
-- validity window, total and per-customer usage limits, plan scoping -- and it does
-- it with numeric money and timestamptz instead of the affiliate schema's double
-- precision and naive timestamps.
--
-- The bigger win is coupon_redemptions: it already records org_id (a real foreign
-- key to the customer) and revenue_generated per redemption, which is exactly the
-- input a commission is calculated from. The affiliate schema's equivalent,
-- affiliate."Referral".customerIdentifier, is free text with no foreign key.
--
-- Folding the two together also means one code namespace and one validation path
-- (lib/billing/coupons.ts), so an affiliate code cannot collide with an admin
-- coupon and does not need a parallel redemption implementation.
--
-- The three columns below are the only things coupons was missing: who earns on
-- the code, at what rate, and for how long.
--
-- NOTE: nothing here touches the affiliate schema. Those tables keep working
-- untouched until the affiliate program moves to its own Next.js project.

-- ---------- affiliate attribution ----------

alter table public.coupons
  add column if not exists affiliate_id text,
  add column if not exists commission_rate numeric(5, 2),
  add column if not exists commission_duration_months integer;

-- affiliate_id deliberately has NO foreign key. The affiliate program is being
-- offloaded to its own project and the affiliate schema will be dropped later, so
-- a constraint into affiliate."Affiliate" would only have to be torn down again.
-- It is text, not uuid, because the current affiliate app issues Prisma cuids.
comment on column public.coupons.affiliate_id is
  'Affiliate who earns commission on this code. Null = ordinary admin coupon, no commission. Intentionally unconstrained: the affiliate identity store lives in a separate application.';

comment on column public.coupons.commission_rate is
  'Percent of revenue_generated paid to the affiliate. Null = inherit the affiliate profile default (currently 20). Ignored when affiliate_id is null.';

comment on column public.coupons.commission_duration_months is
  'How many months commission accrues from a redemption before it stops. Null = inherit the affiliate program default (currently 12). Ignored when affiliate_id is null.';

do $$
begin
  if not exists (
    select 1 from pg_constraint where conname = 'coupons_commission_rate_range'
  ) then
    alter table public.coupons
      add constraint coupons_commission_rate_range
      check (commission_rate is null or (commission_rate >= 0 and commission_rate <= 100));
  end if;

  if not exists (
    select 1 from pg_constraint where conname = 'coupons_commission_duration_positive'
  ) then
    alter table public.coupons
      add constraint coupons_commission_duration_positive
      check (commission_duration_months is null or commission_duration_months > 0);
  end if;
end
$$;

-- Partial: the vast majority of coupons are ordinary admin coupons with no
-- affiliate, and the only query this serves is "codes belonging to affiliate X".
create index if not exists idx_coupons_affiliate
  on public.coupons (affiliate_id)
  where affiliate_id is not null;

-- ---------- drop the Stripe mirror columns ----------
--
-- Billing moved from Stripe to SkipCash (lib/billing/skipcash-billing.ts). These
-- three columns held Stripe object ids and are now dead: nothing in the codebase
-- reads or writes them -- they appear only as Drizzle column definitions in
-- lib/db/admin-schema.ts, which this change removes too.
--
-- Data being discarded: the single dev coupon row carries a stripe_coupon_id and
-- stripe_promotion_code_id, both meaningless against SkipCash. No redemption row
-- has ever had a stripe_event_id.

alter table public.coupons
  drop column if exists stripe_coupon_id,
  drop column if exists stripe_promotion_code_id;

alter table public.coupon_redemptions
  drop column if exists stripe_event_id;
