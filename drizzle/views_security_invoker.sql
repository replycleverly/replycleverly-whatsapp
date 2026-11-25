-- ReplyCleverly — fix Supabase linter "security_definer_view" findings.
-- Views default to SECURITY DEFINER semantics: they read base tables with the
-- view owner's (postgres) privileges, bypassing RLS. All base tables here have
-- RLS enabled with no policies (deny-all for anon/authenticated), so the only
-- effect of definer semantics was letting anyone with the anon key read these
-- views through PostgREST. The app only queries them server-side via Drizzle
-- as the table owner, which is unaffected by this change.
-- If a client-side (PostgREST) read of pricing_plans_with_features is ever
-- needed for a public pricing page, add explicit SELECT policies on
-- pricing_plans / plan_permissions / plan_permissions_assignment /
-- plan_pricing instead of reverting this.
ALTER VIEW public.pricing_plans_with_features SET (security_invoker = true);
ALTER VIEW public.user_role_status SET (security_invoker = true);
ALTER VIEW public.team_with_plan_limits SET (security_invoker = true);
