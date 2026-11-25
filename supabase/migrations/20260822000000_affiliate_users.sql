-- affiliate_users (+ the UUIDv7 helper)
--
-- An ordinary incremental migration: it runs on every environment, on top of
-- the baseline. It is NOT part of 20260821000000_production_baseline.sql, which
-- reproduces the dev/staging schema as it stood on 2026-08-21 — this table does
-- not exist there, so it belongs here rather than being back-dated into the
-- baseline. Every statement is idempotent, so it is safe on a database that
-- already has these objects.
--
-- WHAT THIS REPLACES
-- Dev/staging carries a separate `affiliate` schema: 11 PascalCase tables owned
-- by an `affiliate_app` role and managed by a standalone Prisma codebase.
-- Production gets none of that schema. Everything lives in `public`, and for now
-- only ONE of those eleven tables is carried over:
--
--   affiliate."User" → public.affiliate_users
--
-- The other ten (Affiliate, AffiliateApplication, PromoCode, CampaignCode,
-- Referral, Commission, Payout, PayoutItem, UpgradeHistory, Session) are
-- deliberately left out. Affiliate attribution already has a home on the public
-- side — `coupons.affiliate_id` / `commission_rate` / `commission_duration_months`
-- with `coupon_redemptions` recording `org_id` and `revenue_generated` — so the
-- parallel referral/commission machinery is not needed to ship. Add tables back
-- as the feature actually requires them, one migration at a time; the original
-- shapes are documented in AFFILIATE_SCHEMA.md.
--
-- Two consequences of standing alone:
--   * `application_id` is gone. It pointed at affiliate."AffiliateApplication",
--     which is not being created; a dangling uuid column would be worse than no
--     column. Reintroduce it with the applications table if that flow returns.
--   * nothing references affiliate_users yet, so it has no inbound foreign keys.
--
-- Conversions from the Prisma original:
--   * camelCase → snake_case columns
--   * `text` cuid primary key → `uuid` DEFAULT public.uuid_generate_v7()
--   * `timestamp(3) without time zone` → `timestamptz`
--   * email → `extensions.citext`, so uniqueness is case-insensitive without a
--     lower() index (same as user_profile.email_id)
--   * `updated_at` is nullable and maintained by the shared
--     `public.set_updated_at()` trigger rather than by the application

-- ---------- UUIDv7 generator -----------------------------------------------
-- Postgres gained a native uuidv7() in 18; this database is 17.6 and the
-- pg_uuidv7 extension is not available on the project, so the function is
-- defined here. Replace the body with a call to the built-in after a major
-- upgrade — the signature is what the DEFAULT below depends on.
--
-- How it works: take a v4 from gen_random_uuid(), overwrite the first 6 bytes
-- with the current Unix time in milliseconds, then flip the two version bits
-- that turn 0100 (v4) into 0111 (v7). The RFC 4122 variant bits are already
-- correct in a v4, so they are left alone.
--
-- Why v7: the timestamp prefix makes new rows sort and insert in time order, so
-- B-tree pages fill sequentially instead of the random scatter v4 causes — and
-- an id carries its own creation time. This is the default to reach for on new
-- tables; the 62 tables inherited from the dump still use gen_random_uuid().
CREATE OR REPLACE FUNCTION public.uuid_generate_v7()
RETURNS uuid
LANGUAGE sql
VOLATILE
PARALLEL SAFE
AS $$
  SELECT encode(
    set_bit(
      set_bit(
        overlay(
          uuid_send(gen_random_uuid())
          PLACING substring(int8send(floor(extract(epoch FROM clock_timestamp()) * 1000)::bigint) FROM 3)
          FROM 1 FOR 6
        ),
        52, 1
      ),
      53, 1
    ),
    'hex'
  )::uuid;
$$;

COMMENT ON FUNCTION public.uuid_generate_v7() IS
  'Time-ordered UUID (RFC 9562 version 7). Stand-in for the native uuidv7() added in Postgres 18; swap the body for the built-in after upgrading.';

-- ---------- enum ------------------------------------------------------------
-- Prefixed, because a bare `user_role` would sit awkwardly among the 22 enums
-- public already has (approval_status, permission_scope, status_enum, …) and
-- says nothing about which users it describes.
DO $$
BEGIN
  -- Guarded on (schema, name), not name alone: an identically named type in
  -- another schema must not make this silently skip creating ours.
  IF NOT EXISTS (SELECT 1 FROM pg_type t JOIN pg_namespace n ON n.oid = t.typnamespace
                 WHERE n.nspname = 'public' AND t.typname = 'affiliate_user_role') THEN
    CREATE TYPE public.affiliate_user_role AS ENUM ('AFFILIATE', 'ADMIN');
  END IF;
END
$$;

-- ---------- affiliate_users -------------------------------------------------
-- Login accounts for the affiliate portal. Separate from user_profile for now;
-- folding these in as a user profile type is the follow-up (see below).
CREATE TABLE IF NOT EXISTS public.affiliate_users (
  id uuid PRIMARY KEY DEFAULT public.uuid_generate_v7(),
  email extensions.citext NOT NULL UNIQUE,
  password text NOT NULL,
  first_name text,
  last_name text,
  is_active boolean NOT NULL DEFAULT true,
  must_reset_password boolean NOT NULL DEFAULT true,
  role public.affiliate_user_role NOT NULL DEFAULT 'AFFILIATE',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz
);

COMMENT ON TABLE public.affiliate_users IS
  'Affiliate portal login accounts. The only table carried over from the retired `affiliate` schema; the referral/commission tables are added back when the feature needs them.';
COMMENT ON COLUMN public.affiliate_users.password IS
  'Password hash carried over from the standalone affiliate app. Retire in favour of Supabase auth when affiliates become users with their own user_profile type.';
COMMENT ON COLUMN public.affiliate_users.role IS
  'AFFILIATE = a partner; ADMIN = staff administering the program. Unrelated to user_profile.is_admin or the admin_users console.';

CREATE OR REPLACE TRIGGER affiliate_users_set_updated_at
  BEFORE UPDATE ON public.affiliate_users
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- ---------- still to come ---------------------------------------------------
-- 1. affiliates → user_profile. Once affiliates are users with their own profile
--    type, this table collapses into user_profile: drop `password` (Supabase
--    auth owns credentials) and keep whatever affiliate-specific fields survive.
-- 2. Referral attribution. When commissions need paying, the path already open
--    on the public side is coupons.affiliate_id + coupon_redemptions (org_id,
--    revenue_generated) — a real foreign key to the customer, which the old
--    Referral.customerIdentifier free-text column never had.
