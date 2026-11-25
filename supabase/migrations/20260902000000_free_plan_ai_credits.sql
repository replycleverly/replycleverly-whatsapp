-- Free plan: the missing ai_credits_per_month allowance.
--
-- `free` is the default org_plan_id for every new organization
-- (organizations.org_plan_id DEFAULT 'free'), but it was seeded with only two
-- plan_permissions_assignment rows — ai_response_enabled and ai_voice_enabled.
-- It never got an `ai_credits_per_month` row, while starter/growth/scale/
-- enterprise all did.
--
-- That gap silently killed the chat bot for every free-plan org. The worker's
-- credit gate (workers/rc-widget-websocket: ChatRoom.incrementAiMessageCount →
-- TeamMetadataDO /increment-ai-msg-count) resolves the allowance from the
-- team_with_plan_limits view, which INNER JOINs plan_permissions_assignment —
-- so a plan with no assignment row for the code produces no row at all, the
-- limit reads as NULL, the DO answers 500, and the gate fails closed. The
-- visitor's message was stored and broadcast to agents, but the AI was never
-- invoked and nothing was ever sent back. No user-facing error either: the
-- widget just sat silent.
--
-- 50 is not a new number: it is already plan_permissions.default_value for
-- this code, and already the free tier's credits in the static entitlements
-- matrix (lib/plans/entitlements.ts). The dashboard has been resolving the
-- free plan at 50 all along (lib/plans/limits.ts LEFT JOINs and falls back to
-- default_value); only the worker's view-based path saw nothing. This makes
-- the assignment table agree with both.
--
-- DEPLOY ORDERING: independent — safe to apply before or after any build.
-- It only adds data that existing code already knows how to read. Apply to
-- dev/staging first (manual dispatch), then production.
--
-- NOTE: plan_permissions_assignment has no unique key on
-- (plan_id, permission_code), so idempotency is by WHERE NOT EXISTS rather
-- than ON CONFLICT. The UPDATE below repairs a row that exists but was left
-- inactive or valueless, so re-running this migration always converges.

insert into public.plan_permissions_assignment
  (id, plan_id, permission_code, limit_value, is_active, created_at)
select gen_random_uuid(), 'free', 'ai_credits_per_month', '50', true, now()
where not exists (
  select 1
  from public.plan_permissions_assignment
  where plan_id = 'free'
    and permission_code = 'ai_credits_per_month'
);

update public.plan_permissions_assignment
set limit_value = '50',
    is_active = true,
    updated_at = now()
where plan_id = 'free'
  and permission_code = 'ai_credits_per_month'
  and (is_active = false or limit_value is null or btrim(limit_value) = '');
