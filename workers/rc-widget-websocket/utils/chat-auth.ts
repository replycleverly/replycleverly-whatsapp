import type { SupabaseClient } from '@supabase/supabase-js';
import { MESSAGE_SENDER_TYPE, type ConnectionRole } from '../lib/constants/chat-room.constants';
import { authorizeAgentForPresence, extractAgentAccessToken } from './agents';
import { getConversationAssignmentState, getConversationRouting } from './supabase';
import { verifySessionToken } from './tokens';
import { createLogger } from './logger';

const log = createLogger('chat_auth');

export type ChatAuthResult =
	| { authorized: true; role: ConnectionRole; agentId?: string; teamId?: string; visitorId?: string }
	| { authorized: false; status: number; message: string };

/** Authorize REST chat requests from visitors (session token) or agents (Supabase JWT). */
export async function authorizeChatRestRequest(
	env: Env,
	supabase: SupabaseClient,
	request: Request,
	conversationId: string,
	/** `write`: the request posts a message (a resolved comment still lets agents READ its thread). */
	options?: { agentId?: string; roleHint?: ConnectionRole; write?: boolean },
): Promise<ChatAuthResult> {
	const url = new URL(request.url);
	const roleHint = options?.roleHint ?? url.searchParams.get('role');

	try {
		if (roleHint === MESSAGE_SENDER_TYPE.AGENT || options?.agentId) {
			log.info('agent_found_verifying_agent_access_token');
			const agentId = options?.agentId ?? url.searchParams.get('agent_id') ?? '';
			if (typeof agentId !== 'string' || agentId.trim() === '') {
				log.warn('invalid_agent_id', { agentId });
				return { authorized: false, status: 400, message: 'agent_id is required' };
			}

			// A comment is open to every agent of its team — nobody claims it, so there
			// is no assignment to demand. The agent must still be a live agent of the
			// conversation's team (checked below with the same rule as the assigned
			// path), and a comment that is already resolved takes no further reply.
			const routing = await getConversationRouting(supabase, conversationId);
			if (routing?.kind === 'comment') {
				if (options?.write && routing.status === 'resolved') {
					return {
						authorized: false,
						status: 409,
						message: 'This comment is already resolved. If the customer comments again it will reopen as a new conversation.',
					};
				}
				const commentAuth = await authorizeAgentForPresence(env, supabase, {
					agentId,
					teamId: routing.teamId,
					accessToken: extractAgentAccessToken(request, url),
				});
				if (!commentAuth.authorized) {
					log.warn('unauthorized_agent_for_comment', { agentId });
					return { authorized: false, status: commentAuth.status, message: commentAuth.message };
				}
				return { authorized: true, role: MESSAGE_SENDER_TYPE.AGENT, agentId, teamId: routing.teamId };
			}

			const assignment = await getConversationAssignmentState(supabase, conversationId);
			if (assignment.status !== 'assigned') {
				log.warn('conversation_is_not_assigned_to_agent', { conversationId });
				return { authorized: false, status: 409, message: 'Conversation is not assigned to an agent' };
			}
			if (assignment.agentId !== agentId) {
				log.warn('conversation_is_not_assigned_to_this_agent', { conversationId, agentId });
				return { authorized: false, status: 403, message: 'Conversation is not assigned to this agent' };
			}

			const accessToken = extractAgentAccessToken(request, url);
			const auth = await authorizeAgentForPresence(env, supabase, {
				agentId,
				teamId: assignment.teamId,
				accessToken,
			});
			if (!auth.authorized) {
				log.warn('unauthorized_agent', { agentId });
				return { authorized: false, status: auth.status, message: auth.message };
			}

			return { authorized: true, role: MESSAGE_SENDER_TYPE.AGENT, agentId, teamId: assignment.teamId };
		}
		log.info('user_found_verifying_session_token');
		const sessionToken = extractBearerToken(request) ?? url.searchParams.get('session_token')?.trim() ?? null;
		if (!sessionToken) {
			log.warn('no_session_token_found');
			return { authorized: false, status: 401, message: 'Unauthorized' };
		}

		const verified = await verifySessionToken(sessionToken, env.WIDGET_SESSION_SECRET);
		if (!verified || verified.conversation_id !== conversationId) {
			log.warn('invalid_or_mismatched_session_token');
			return { authorized: false, status: 401, message: 'Unauthorized' };
		}
		return { authorized: true, role: MESSAGE_SENDER_TYPE.USER, visitorId: verified.visitor_id };
	} catch (error) {
		log.error('authorize_chat_request_failed', { error });
		return { authorized: false, status: 500, message: 'An unexpected error occurred' };
	}
}

function extractBearerToken(request: Request): string | null {
	const authorization = request.headers.get('Authorization');
	if (typeof authorization === 'string' && authorization.startsWith('Bearer ')) {
		const token = authorization.slice('Bearer '.length).trim();
		return token || null;
	}
	return null;
}

/** Authorize GET message — visitor session or assigned agent on the conversation. */
export async function authorizeChatMessageRead(
	env: Env,
	supabase: SupabaseClient,
	request: Request,
	conversationId: string,
): Promise<ChatAuthResult> {
	const url = new URL(request.url);
	const agentId = url.searchParams.get('agent_id');

	if (agentId) {
		return await authorizeChatRestRequest(env, supabase, request, conversationId, {
			agentId,
			roleHint: MESSAGE_SENDER_TYPE.AGENT,
		});
	}

	return await authorizeChatRestRequest(env, supabase, request, conversationId, {
		roleHint: MESSAGE_SENDER_TYPE.USER,
	});
}
