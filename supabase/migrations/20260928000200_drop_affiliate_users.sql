-- Drop public.affiliate_users and its enum.
--
-- WHY
-- 20260822000000_affiliate_users.sql carried affiliate."User" over as a
-- placeholder for the affiliate portal. Nothing ever used it: no code in this
-- repo (dashboard, workers, Cloud Run) reads or writes it, no foreign key,
-- function or view references it, and it holds 0 rows on dev/staging and
-- production (checked 2026-09-28). Affiliate attribution lives on
-- coupons.affiliate_id + coupon_redemptions, which never pointed at it.
--
-- WHAT STAYS
--   * public.uuid_generate_v7() — created in the same migration, but it is the
--     key default of every table added since (booking, email_deliveries,
--     conversation_status_events, admin RBAC, …).
--   * The dev/staging-only `affiliate` schema (incl. affiliate."User") — it is
--     owned by the separate Prisma app and is not this file's business.
--   * 20260822000000_affiliate_users.sql itself — it is recorded as applied on
--     every environment; deleting or editing it would break `db push`. A fresh
--     database creates the table there and drops it here.
--
-- SAFETY
-- Refuses to run if the table holds any rows, so real accounts are never
-- deleted by a schema cleanup. Idempotent: a no-op once the table is gone.
--
-- DEPLOY ORDERING
-- None — nothing reads the table.

DO $$
DECLARE
  n bigint;
BEGIN
  IF to_regclass('public.affiliate_users') IS NOT NULL THEN
    EXECUTE 'SELECT count(*) FROM public.affiliate_users' INTO n;
    IF n > 0 THEN
      RAISE EXCEPTION 'public.affiliate_users has % row(s); refusing to drop it. Move or delete them first.', n;
    END IF;
  END IF;
END
$$;

DROP TABLE IF EXISTS public.affiliate_users;
DROP TYPE IF EXISTS public.affiliate_user_role;
