-- Retire the legacy `public.profiles` table, `public.handle_new_user()` and the
-- `on_auth_user_created` signup trigger on `auth.users`.
--
-- ── DEPLOY ORDERING ─────────────────────────────────────────────────────────
-- Anytime. No application code reads any of these three objects, so this
-- migration has no ordering relationship with any deploy. It can land before
-- or after any worker or dashboard release.
--
-- ── WHAT THESE OBJECTS WERE ─────────────────────────────────────────────────
-- `on_auth_user_created` fired `handle_new_user()` on every insert into
-- auth.users, which copied full_name/phone/country out of the new user's auth
-- metadata into a `public.profiles` row. Nothing ever read that row back: the
-- application reads `user_profile` in ~70 places and `profiles` in exactly zero,
-- and account provisioning is done by application code in
-- lib/onboarding/provision.ts (called from app/(dashboard)/layout.tsx), which
-- creates the `organizations` + `user_profile` rows from the same metadata.
-- Signup is unaffected.
--
-- ── VERIFIED ON DEV BEFORE WRITING THIS (2026-09-09, 38 rows / 38 auth users) ─
--   * phone, country and business_name are NULL on every single row
--   * of 17 non-null full_name values, all 17 duplicate
--     auth.users.raw_user_meta_data->>'full_name', which this file does not
--     touch. The one row that differs is null in `profiles` and populated in
--     auth.users, so nothing here is a sole copy of anything
--   * zero foreign keys point at `profiles` from any table
--   * zero views and zero functions (other than handle_new_user) reference it
--   * its only dependents are 3 self-scoped RLS policies, dropped with the table
--
-- ── STATE PER ENVIRONMENT ───────────────────────────────────────────────────
-- Production already dropped all three when it APPLIED the baseline, whose
-- SECTION 4 does exactly this; there every statement below is a no-op. Dev and
-- staging REGISTERED the baseline (no SQL ran), so the objects survived there —
-- they are what this migration is for.
--
-- ── ORDER MATTERS ───────────────────────────────────────────────────────────
-- Trigger, then function, then table. The trigger runs inside GoTrue's signup
-- transaction and inserts into `profiles`, so a trigger left alive without its
-- table would abort every registration ("Database error saving new user").
-- Statements are deliberately NOT wrapped in an exception handler: the CLI runs
-- this file in one transaction, so if dropping the trigger on auth.users fails
-- on permissions the whole file rolls back, the table stays, and signup keeps
-- working. The function is dropped without CASCADE so any unexpected extra
-- dependency surfaces as an error instead of being silently destroyed.

DROP TRIGGER IF EXISTS on_auth_user_created ON auth.users;

DROP FUNCTION IF EXISTS public.handle_new_user();

DROP TABLE IF EXISTS public.profiles;
