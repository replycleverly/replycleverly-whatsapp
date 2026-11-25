import { getEligibleAgentsForAssignment } from './agents';
import { assignConversationToAgentManual, createSupabaseClient, getConversationById } from './supabase';
import { cancelDispatcherQueue } from './agent-dispatcher';
import { RC_API_KEY_HEADER } from './rc-api-key';
import type { AssignConversationAgentResult } from '../lib/types/supabase.types';
import type { MessageSenderType } from '../lib/constants/chat-room.constants';
import { createLogger } from './logger';

const log = createLogger('assignment');

/**
 * Count agents who are both PostgreSQL-eligible (AVAILABLE for this team) and
 * live (an ONLINE presence socket). This is the escalation admission gate: with
 * no agent to claim it, a conversation must never enter the waiting queue.
 */
export async function countAssignableAgents(env: Env, input: { teamId: string; groupId?: string | null }): Promise<number> {
	const eligibleAgents = await getEligibleAgentsForAssignment(env, input);
	if (eligibleAgents.length === 0) return 0;

	const candidateIds = eligibleAgents.map((a) => a.agentId).join(',');
	const presenceId = env.TEAM_PRESENCE?.idFromName(input.teamId);
	const presence = env.TEAM_PRESENCE?.get(presenceId!);
	const availabilityUrl = new URL(`https://presence.internal/presence/${input.teamId}/availability`);
	availabilityUrl.searchParams.set('candidate_agent_ids', candidateIds);

	const response = await presence?.fetch(new Request(availabilityUrl.toString(), { method: 'GET' }));
	if (!response?.ok) return 0;

	const body = (await response?.json()) as { assignable_agent_count?: number };
	return typeof body.assignable_agent_count === 'number' ? body.assignable_agent_count : 0;
}

export type ManualAssignConversationInput = {
	conversationId: string;
	agentId: string;
	/** User ID of the manager or agent performing the manual assignment. */
	assignedBy: string;
};

export type ManualAssignConversationResult = { ok: true; result: AssignConversationAgentResult } | { ok: false; error: string };

/**
 * Manual assignment from a dashboard or admin action.
 * Bypasses auto-assignment candidate selection and records assigned_by for audit.
 */
export async function manuallyAssignConversation(env: Env, input: ManualAssignConversationInput): Promise<ManualAssignConversationResult> {
	const supabase = createSupabaseClient(env);
	const result = await assignConversationToAgentManual(supabase, input.conversationId, input.agentId, input.assignedBy);

	if (!result) {
		return { ok: false, error: 'Failed to assign conversation' };
	}

	const conversation = await getConversationById(supabase, input.conversationId);
	if (conversation?.team_id) {
		await cancelDispatcherQueue(env, { teamId: conversation.team_id, conversationId: input.conversationId });
	}

	return { ok: true, result };
}

export type ReleaseConversationInput = {
	conversationId: string;
	teamId: string;
	/** Optional — used to decrement in-memory agent load in TeamPresence. */
	agentId?: string;
};

export type ReleaseConversationResult = { ok: true; previousAgentId: string | null } | { ok: false; error: string; status: number };

/**
 * Release a conversation back to the AI workflow.
 * Closes the active assignment history row and clears conversations.assigned_agent_id.
 */
export async function releaseConversationFromAgent(env: Env, input: ReleaseConversationInput): Promise<ReleaseConversationResult> {
	const presenceId = env.TEAM_PRESENCE?.idFromName(input.teamId);
	const presence = env.TEAM_PRESENCE?.get(presenceId!);
	const releaseUrl = new URL(`https://presence.internal/presence/${input.teamId}/release`);

	const response = await presence?.fetch(
		new Request(releaseUrl.toString(), {
			method: 'POST',
			headers: {
				'Content-Type': 'application/json',
				[RC_API_KEY_HEADER]: env.RC_API_KEY ?? '',
			},
			body: JSON.stringify({
				conversation_id: input.conversationId,
				agent_id: input.agentId,
			}),
		}),
	);

	if (!response?.ok) {
		const body = (await response?.json().catch(() => ({}))) as { error?: string };
		return {
			ok: false,
			error: body.error ?? 'Failed to release conversation',
			status: response?.status ?? 500,
		};
	}

	const body = (await response?.json()) as { previous_agent_id?: string | null };
	return { ok: true, previousAgentId: body.previous_agent_id ?? null };
}

export type SendMessageToAgentInput = {
	conversationId: string;
	teamId: string;
	/** Omit or pass [] to broadcast to every connected agent of the team. */
	candidateAgentIds?: string[];
	sender: MessageSenderType;
	messageId: string;
	/** Set for a comment / story conversation; rides on the live frame. */
	surface?: 'comment' | 'story' | null;
};

export type SendMessageToAgentResult = { ok: true } | { ok: false; error: string; status: number };

export async function sendMessageToAgent(env: Env, input: SendMessageToAgentInput): Promise<SendMessageToAgentResult> {
	const presenceId = env.TEAM_PRESENCE?.idFromName(input.teamId);
	const presence = env.TEAM_PRESENCE?.get(presenceId!);
	const url = `https://presence.internal/presence/${input.teamId}/send_message_to_agent`;
	const sendMessageUrl = new URL(url);
	log.info('send_message_to_agent_url', { url });
	const response = await presence?.fetch(sendMessageUrl.toString(), {
		method: 'POST',
		headers: { 'Content-Type': 'application/json' },
		body: JSON.stringify({
			conversationId: input.conversationId,
			candidateAgentIds: input.candidateAgentIds,
			sender: input.sender,
			messageId: input.messageId,
			...(input.surface ? { surface: input.surface } : {}),
		}),
	});

	if (!response?.ok) {
		const body = (await response?.json().catch(() => ({}))) as { error?: string };
		log.error('send_message_to_agent_failed', { httpStatus: response?.status, body });
		return { ok: false, error: body.error ?? 'Failed to send message', status: response?.status ?? 500 };
	}

	return { ok: true };
}

export type SendTypingToAgentInput = {
	conversationId: string;
	teamId: string;
	candidateAgentIds: string[];
	isTyping: boolean;
	sender: MessageSenderType;
	visitorId?: string;
};

export type SendTypingToAgentResult = { ok: true } | { ok: false; error: string; status: number };

export async function sendTypingToAgent(env: Env, input: SendTypingToAgentInput): Promise<SendTypingToAgentResult> {
	const presenceId = env.TEAM_PRESENCE?.idFromName(input.teamId);
	const presence = env.TEAM_PRESENCE?.get(presenceId!);
	const url = `https://presence.internal/presence/${input.teamId}/send_typing_to_agent`;
	const sendTypingUrl = new URL(url);
	const response = await presence?.fetch(sendTypingUrl.toString(), {
		method: 'POST',
		headers: { 'Content-Type': 'application/json' },
		body: JSON.stringify({
			conversationId: input.conversationId,
			candidateAgentIds: input.candidateAgentIds,
			isTyping: input.isTyping,
			sender: input.sender,
			visitorId: input.visitorId,
		}),
	});

	if (!response?.ok) {
		const body = (await response?.json().catch(() => ({}))) as { error?: string };
		log.error('send_typing_to_agent_failed', { httpStatus: response?.status, body });
		return { ok: false, error: body.error ?? 'Failed to send typing', status: response?.status ?? 500 };
	}

	return { ok: true };
}

/**
 * Tell every connected agent of the team a conversation was resolved, so it
 * leaves their "Open & snoozed" list live instead of on the next refresh.
 * Best-effort: the database write that resolved it is the source of truth.
 */
export async function broadcastConversationResolvedToTeam(env: Env, input: { teamId: string; conversationId: string; source: string }): Promise<void> {
	try {
		const presenceId = env.TEAM_PRESENCE?.idFromName(input.teamId);
		const presence = env.TEAM_PRESENCE?.get(presenceId!);
		await presence?.fetch(`https://presence.internal/presence/${input.teamId}/notify_conversation_resolved`, {
			method: 'POST',
			headers: { 'Content-Type': 'application/json', 'X-RC-API-KEY': env.RC_API_KEY ?? '' },
			body: JSON.stringify({ conversation_id: input.conversationId, source: input.source }),
		});
	} catch (error) {
		log.error('broadcast_conversation_resolved_failed', { conversationId: input.conversationId, error });
	}
}
