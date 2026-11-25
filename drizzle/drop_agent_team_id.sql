-- Stage 2 of the multi-team agent model: the transitional single-team
-- routing pointer is gone. The chat worker (workers/rc-widget-websocket)
-- now resolves eligibility from user_team_assignments.is_agent (TEAM-level
-- agents) / user_level = 'ORG' (org-wide agents), enforces the team's
-- per-agent cap (teams.agent_max_capacity) against open chats of that team,
-- and treats user_profile.agent_max_capacity as the agent's TOTAL open-chat
-- limit. Nothing reads agent_team_id anymore.

ALTER TABLE public.user_profile DROP COLUMN agent_team_id;
