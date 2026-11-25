-- Per-team agent enrolment (stage 1 of the multi-team agent model).
-- Agent ↔ team is one-to-many: an agent may serve several teams, so "takes
-- chats for THIS team" moves onto the assignment row.
--   * user_profile.agent_role stays the master "is an agent at all" switch.
--   * user_profile.agent_availability_status stays the GLOBAL presence.
--   * user_profile.agent_max_capacity = the agent's TOTAL open-chat limit
--     across all teams; teams.agent_max_capacity = the team's per-agent cap.
--   * ORG-level agents serve every team and need no is_agent rows.
--   * user_profile.agent_team_id is TRANSITIONAL: still written for the chat
--     worker (rc-widget-websocket) until it migrates; dropped in stage 2.

ALTER TABLE public.user_team_assignments
  ADD COLUMN IF NOT EXISTS is_agent boolean NOT NULL DEFAULT false;

-- Backfill: enrol each agent on the team their routing pointer names.
UPDATE public.user_team_assignments uta
SET is_agent = true
FROM public.user_profile up
WHERE up.id = uta.user_id
  AND up.agent_role IS NOT NULL
  AND up.agent_team_id = uta.team_id;

-- TEAM-level agents whose pointer matched none of their assignments (or was
-- NULL): enrol them on every team they belong to.
UPDATE public.user_team_assignments uta
SET is_agent = true
FROM public.user_profile up
WHERE up.id = uta.user_id
  AND up.agent_role IS NOT NULL
  AND up.user_level = 'TEAM'
  AND NOT EXISTS (
    SELECT 1 FROM public.user_team_assignments x
    WHERE x.user_id = up.id AND x.is_agent = true
  );
