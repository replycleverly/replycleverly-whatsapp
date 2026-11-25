import type { SupabaseClient } from '@supabase/supabase-js';
import { AGENT_AVAILABILITY_STATUS } from '../lib/constants/chat-room.constants';
import { queryPgRead } from './pg';
import type { EligibleAgent, EligibleAgentRow, AgentPresenceAuthResult } from '../lib/types/agent.types';
import { createLogger } from './logger';

const log = createLogger('agents');

/**
 * Agents a conversation may be offered to: the agent has switched themselves
 * AVAILABLE and serves this team (ORG-level agents serve every team; TEAM-level
 * agents serve the teams they are enrolled on via user_team_assignments.is_agent).
 *
 * There is no capacity limit — conversations are claimed by agents, never pushed
 * onto them, so an agent's open-chat count never gates eligibility.
 */
export async function getEligibleAgentsForAssignment(
	env: Env,
	input: { teamId: string; groupId?: string | null },
): Promise<EligibleAgent[]> {
	try {
		const params: unknown[] = [input.teamId, AGENT_AVAILABILITY_STATUS.AVAILABLE];
		let groupJoin = '';
		let groupFilter = '';

		if (input.groupId) {
			// Group filtering happens in PostgreSQL so routing rules narrow the
			// pool before live presence is evaluated.
			groupJoin = `
			INNER JOIN agent_group_members agm
				ON agm.user_id = up.id
				AND agm.team_id = $1
				AND agm.is_active = true
			INNER JOIN agent_groups ag
				ON ag.id = agm.agent_group_id
				AND ag.is_active = true
		`;
			groupFilter = `AND agm.agent_group_id = $3`;
			params.push(input.groupId);
		}

		const query = `
		SELECT up.id AS agent_id
		FROM user_profile up
		INNER JOIN teams t
			ON t.id = $1
			AND t.is_active = true
			AND t.status = 'ACTIVE'
		${groupJoin}
		WHERE up.agent_role IS NOT NULL
			AND up.is_active = true
			AND up.status = 'ACTIVE'
			AND up.agent_availability_status = $2
			-- Same tenant as the team. 'ORG' below means every team in the
			-- agent's OWN org; unpinned it matches every other tenant's
			-- ORG-level agents too.
			AND up.org_id = t.org_id
			AND (
				up.user_level = 'ORG'
				OR EXISTS (
					SELECT 1
					FROM user_team_assignments uta
					WHERE uta.user_id = up.id
						AND uta.team_id = $1
						AND uta.is_agent = true
				)
			)
			${groupFilter}
	`;

		const result = await queryPgRead<EligibleAgentRow>(env, query, params);

		return (result?.rows ?? []).map((row) => ({ agentId: row.agent_id }));
	} catch (error) {
		log.error('get_eligible_agents_for_assignment_failed', { error });
		throw error;
	}
}

/**
 * Authorize an agent for presence websocket connect.
 * Verifies Supabase access token, active agent account, and team membership.
 */
export async function authorizeAgentForPresence(
	env: Env,
	supabase: SupabaseClient,
	input: { agentId: string; teamId: string; accessToken: string | null },
): Promise<AgentPresenceAuthResult> {
	try {
		if (typeof input.accessToken !== 'string' || input.accessToken.trim() === '') {
			log.error('access_token_is_required');
			return { authorized: false, status: 401, message: 'Unauthorized' };
		}

		const { data: authData, error: authError } = await supabase.auth.getUser(input.accessToken);
		if (authError || !authData.user) {
			log.error('get_user_from_supabase_failed', { error: authError });
			return { authorized: false, status: 401, message: 'Unauthorized' };
		}

		if (authData.user.id !== input.agentId) {
			log.error('user_id_mismatch', { id: authData.user.id, agentId: input.agentId });
			return { authorized: false, status: 403, message: 'Forbidden' };
		}

		const query = `
			SELECT up.id
			FROM user_profile up
			INNER JOIN teams t
				ON t.id = $2
				AND t.is_active = true
				AND t.status = 'ACTIVE'
			WHERE up.id = $1
				AND up.agent_role IS NOT NULL
				AND up.is_active = true
				AND up.status = 'ACTIVE'
				-- Same tenant as the team. teamId is caller-supplied, so
				-- without this an ORG-level agent authenticated in one org
				-- passes this check for any other org's team.
				AND up.org_id = t.org_id
				AND (
					up.user_level = 'ORG'
					OR EXISTS (
						SELECT 1
						FROM user_team_assignments uta
						WHERE uta.user_id = up.id
							AND uta.team_id = $2
							AND uta.is_agent = true
					)
				)
		`;
		const result = await queryPgRead<{ id: string }>(env, query, [input.agentId, input.teamId], true);
		if (!result?.rows?.[0]) {
			log.error('agent_not_found', { agentId: input.agentId, teamId: input.teamId });
			return { authorized: false, status: 403, message: 'Forbidden' };
		}

		return { authorized: true };
	} catch (error) {
		log.error('authorize_agent_for_presence_failed', { error });
		return { authorized: false, status: 500, message: 'An unexpected error occurred' };
	}
}

/** Extract Supabase access token from Authorization header or access_token query param. */
export function extractAgentAccessToken(request: Request, url: URL): string | null {
	try {
		const authorization = request.headers.get('Authorization');
		if (typeof authorization === 'string' && authorization.startsWith('Bearer ')) {
			const token = authorization.slice('Bearer '.length).trim();
			if (token) return token;
		}

		const queryToken = url.searchParams.get('access_token')?.trim();
		return queryToken || null;
	} catch (error) {
		log.error('extract_agent_access_token_failed', { error });
		throw error;
	}
}
