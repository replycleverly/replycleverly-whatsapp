-- Coupon support for SkipCash checkout (first payment only — renewals always
-- charge the full catalog price).
--
-- invoices: snapshot the coupon shown on the customer receipt. The discounted
-- VALUE (USD amount off) goes in the existing `discount` column; these two
-- record which coupon produced it and its human-readable terms.
--
-- organization_subscriptions: audit reference of the coupon used at the
-- subscription's first checkout.

alter table invoices
  add column if not exists coupon_code text,
  add column if not exists coupon_discount text;

comment on column invoices.coupon_code is
  'Coupon code applied to this charge (first payment only). Amount off is in `discount`.';
comment on column invoices.coupon_discount is
  'Human-readable coupon terms shown on the receipt, e.g. "20% off" or "$10.00 off".';

alter table organization_subscriptions
  add column if not exists coupon_id uuid,
  add column if not exists coupon_code text,
  add column if not exists coupon_discount numeric(20, 4);

comment on column organization_subscriptions.coupon_id is
  'coupons.id applied at the first checkout (audit; no FK so coupon deletion keeps the trail).';
comment on column organization_subscriptions.coupon_code is
  'Coupon code applied at the first checkout (audit snapshot).';
comment on column organization_subscriptions.coupon_discount is
  'USD discount applied to the FIRST charge only; renewals bill full catalog price.';
