-- Starter ($49) plan: turn AI Chat Assist ON.
--
-- WHAT WAS WRONG
-- `starter` is the $49 tier (public.pricing_plans: id 'starter', price 49.0000),
-- and it was seeded with ai_chat_assist_enabled = 'false' (the baseline's
-- plan_permissions_assignment row, written 2026-07-06). AI Chat Assist was
-- therefore a Growth-and-above feature, while the Knowledge Base tab's own
-- upgrade notice has been telling customers it unlocks on Starter all along
-- (minPlanFor in components/ai-agent/knowledge-base/kb-utils.ts returns
-- "Starter" for this capability). This makes the entitlement match the offer.
--
-- WHY AN UPDATE AND NOT A DELETE
-- plan_permissions.default_value for ai_chat_assist_enabled is 'false', and the
-- dashboard resolves a missing assignment row by falling back to that default
-- (lib/plans/limits.ts LEFT JOINs plan_permissions_assignment). Removing the
-- row would leave the feature off; the value has to be written 'true'.
--
-- ONE ROW, BOTH READERS. Nothing else has to change in the data:
--   * dashboard — readPlanPermissionRows (lib/plans/limits.ts) LEFT JOINs this
--     table and CODE_TO_FEATURE_KEYS maps ai_chat_assist_enabled onto the
--     `aiChatAssist` feature flag and the `aiAssist` knowledge-base tab.
--   * widget worker — the team_with_plan_limits view INNER JOINs this same
--     table, so the worker's plan permissions pick the new value up with no
--     deploy (utils/team-metadata.ts re-reads the metadata DO per call).
--
-- CACHE: the dashboard caches plan-permission rows for up to an hour
-- (unstable_cache `revalidate: 3600`, tag `plan-limits`, which nothing
-- currently revalidates). Expect up to an hour — or a redeploy — before the
-- Knowledge Base tab unlocks for an existing session. The worker is immediate.
--
-- CODE SIDE (already updated in the same change, so the fallback agrees):
-- lib/plans/entitlements.ts now builds `aiChatAssist` from the STARTER tier and
-- sets starter.knowledgeBase.aiAssist = true. That matrix is only the fallback
-- for an unreadable database, but a fallback that disagrees with the DB is a
-- feature that flickers off during a blip.
--
-- DEPLOY ORDERING: independent — safe to apply before or after any build. It
-- only changes a value existing code already reads. Apply to dev/staging first
-- (manual dispatch), then production.
--
-- NOTE: plan_permissions_assignment has no unique key on
-- (plan_id, permission_code), so idempotency is by WHERE NOT EXISTS rather than
-- ON CONFLICT. The UPDATE is the operative statement on any database seeded
-- from the baseline; the INSERT covers one where the row was never created.
-- Re-running this migration always converges.

insert into public.plan_permissions_assignment
  (id, plan_id, permission_code, limit_value, is_active, created_at)
select gen_random_uuid(), 'starter', 'ai_chat_assist_enabled', 'true', true, now()
where not exists (
  select 1
  from public.plan_permissions_assignment
  where plan_id = 'starter'
    and permission_code = 'ai_chat_assist_enabled'
);

update public.plan_permissions_assignment
set limit_value = 'true',
    is_active = true,
    updated_at = now()
where plan_id = 'starter'
  and permission_code = 'ai_chat_assist_enabled'
  and (is_active = false or limit_value is distinct from 'true');
