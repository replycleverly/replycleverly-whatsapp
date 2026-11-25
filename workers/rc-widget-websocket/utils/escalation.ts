import { escalationConfidenceFromSmallint, escalationConfidenceToSmallint, getActiveAssignmentHistory } from './supabase';
import { HANDOVER_STATUS, decideHandoverTransition } from './handover-state';
import type { ConversationTurnResult } from '../lib/types/escalation-detector.types';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { ConversationEscalationState } from '../lib/types/escalation-detector.types';
import { createLogger } from './logger';

const log = createLogger('escalation');

export type HandoverRequestOutcome =
	/** This call moved the conversation from AI custody into the waiting queue. */
	| 'requested'
	/** A handover was already pending — this escalation is a repeat, do nothing. */
	| 'already_waiting'
	/** An agent already owns it — there is nothing to hand over. */
	| 'already_assigned'
	/** The write failed; the caller must retry rather than assume custody moved. */
	| 'failed';

/**
 * Move a conversation from AI custody into the waiting queue, and record why.
 *
 * This is the FIRST thing an escalation does, before group routing, the
 * availability probe, the visitor's confirmation or the dispatcher enqueue.
 * Custody has to change before any of those, for two reasons:
 *
 *  - the bot's silence gate reads `assignment_status`, so until this write
 *    lands a second customer message is still answered by the AI — over a
 *    handover the customer just asked for;
 *  - that second message would also escalate again, producing a duplicate
 *    "connecting you" message and a duplicate queue entry.
 *
 * The WHERE clause is the idempotency guard: only a conversation the AI still
 * holds transitions, so concurrent escalations of the same conversation resolve
 * to exactly one winner and the losers are told `already_waiting` instead of
 * repeating the handover.
 *
 * "The AI still holds it" is status 'none' OR 'timeout'. 'timeout' is a wait
 * that already expired into a ticket, so the AI has the next reply again
 * (utils/handover-state) — and a customer who asks for a person a second time
 * has to be able to re-enter the queue. Without 'timeout' here that second ask
 * matched no row, read back as 'request', and was reported to the caller as
 * `failed`, which sends the escalation down the failure path instead of
 * queueing it.
 */
export async function requestConversationHandover(
	supabase: SupabaseClient,
	conversationId: string,
	result?: Pick<ConversationTurnResult, 'reason' | 'confidence' | 'updated_summary'>,
): Promise<HandoverRequestOutcome> {
	const escalatedAt = new Date().toISOString();

	const { data, error } = await supabase
		.from('conversations')
		.update({
			assignment_status: HANDOVER_STATUS.QUEUED,
			...(result
				? {
						escalation_summary: result.updated_summary ?? result.reason,
						escalation_reason: result.reason,
						escalation_confidence: escalationConfidenceToSmallint(result.confidence),
					}
				: {}),
			escalated_at: escalatedAt,
		})
		.eq('id', conversationId)
		.is('assigned_agent_id', null)
		.in('assignment_status', [HANDOVER_STATUS.NONE, HANDOVER_STATUS.TIMEOUT])
		.select('id');

	if (error) {
		log.error('request_conversation_handover_failed', { conversationId, error });
		return 'failed';
	}

	if (data && data.length > 0) {
		return 'requested';
	}

	// Nothing moved: either somebody beat us to it, or the row is gone. Read the
	// current custody back so the caller can tell a repeat handover request from
	// a genuine failure — the two need opposite handling.
	const { data: current, error: readError } = await supabase
		.from('conversations')
		.select('assigned_agent_id, assignment_status')
		.eq('id', conversationId)
		.maybeSingle();

	if (readError || !current) {
		log.error('request_conversation_handover_state_unknown', { conversationId, error: readError });
		return 'failed';
	}

	const transition = decideHandoverTransition(current);
	// 'request' here means the row moved back to AI custody between the two
	// statements — rare, and safest treated as a failure so the caller retries.
	return transition.action === 'skip' ? transition.reason : 'failed';
}

/**
 * Undo a handover request that could not be completed (the dispatcher enqueue
 * failed, so nothing is watching the wait and no agent was alerted).
 *
 * Without this the conversation would sit in 'queued' with no queue entry
 * behind it: the bot silenced, no wait window, no ticket — permanently stuck on
 * "Waiting for an agent". Returning it to AI custody keeps the customer talking
 * to something while the escalation retry path tries again.
 */
export async function revertConversationHandoverRequest(supabase: SupabaseClient, conversationId: string): Promise<void> {
	const { error } = await supabase
		.from('conversations')
		.update({ assignment_status: HANDOVER_STATUS.NONE, escalated_at: null })
		.eq('id', conversationId)
		.is('assigned_agent_id', null)
		.eq('assignment_status', HANDOVER_STATUS.QUEUED);

	if (error) {
		log.error('revert_conversation_handover_request_failed', { conversationId, error });
	}
}

/**
 * Load escalation state from the active assignment row, or pending fields on
 * conversations when assignment has not succeeded yet.
 */
export async function getConversationEscalationState(
	supabase: SupabaseClient,
	conversationId: string,
): Promise<ConversationEscalationState | null> {
	const activeAssignment = await getActiveAssignmentHistory(supabase, conversationId);
	log.info('active_assignment', { activeAssignment });
	if (activeAssignment?.escalated_at) {
		return {
			escalated: true,
			escalation_summary: activeAssignment.escalation_summary,
			escalation_reason: activeAssignment.escalation_reason,
			escalation_confidence: escalationConfidenceFromSmallint(activeAssignment.escalation_confidence),
			escalated_at: activeAssignment.escalated_at,
		};
	}

	const { data, error } = await supabase
		.from('conversations')
		.select('escalation_summary, escalation_reason, escalation_confidence, escalated_at')
		.eq('id', conversationId)
		.maybeSingle();

	if (error) {
		log.error('load_pending_escalation_state_failed', { error });
		return null;
	}

	if (!data) {
		return null;
	}

	const row = data as {
		escalation_summary: string | null;
		escalation_reason: string | null;
		escalation_confidence: number | null;
		escalated_at: string | null;
	};

	if (!row.escalated_at) {
		return null;
	}

	return {
		escalated: true,
		escalation_summary: row.escalation_summary,
		escalation_reason: row.escalation_reason,
		escalation_confidence: escalationConfidenceFromSmallint(row.escalation_confidence),
		escalated_at: row.escalated_at,
	};
}
