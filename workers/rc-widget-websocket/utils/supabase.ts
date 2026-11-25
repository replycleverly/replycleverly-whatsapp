import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { DEFAULT_AGENT_DISPLAY_NAME, type MessageSenderType } from '../lib/constants/chat-room.constants';
import type {
	MessageRecord,
	MessageAttachmentRecord,
	ConversationAttachmentRow,
	MessageWithAttachments,
	ConversationLookupRecord,
	EscalationAssignmentMetadata,
	ConversationAssignmentState,
	AssignmentStatus,
	InsertConversationInput,
	InsertConversationResult,
	CreateConversationRpcResult,
	AssignConversationAgentResult,
	ConversationAgentHistoryRecord,
	ChatbotScriptRecord,
} from '../lib/types/supabase.types';
import type {
	InsertMessageInput,
	InsertMessageWithIdInput,
	BulkInsertMessageInput,
	BulkInsertAttachmentInput,
} from '../lib/types/supabase.types';
import { KnowledgeChunk } from './knowledge';
import type { CsatState } from './csat';
import { createLogger } from './logger';
import { getUuidV7 } from './keys';

const log = createLogger('supabase');

export function createSupabaseClient(env: Pick<Env, 'SUPABASE_URL' | 'SUPABASE_SERVICE_KEY'>): SupabaseClient {
	const url = env.SUPABASE_URL;
	if (!url) {
		throw new Error('SUPABASE_URL is not configured');
	}
	// Service-key client: no user session to keep. With the auth defaults,
	// supabase-js starts a 30s setInterval token-refresh ticker outside the
	// browser, which blocks Durable Object hibernation and keeps every DO that
	// builds this client in memory (billed duration) until the next restart.
	return createClient(url, env.SUPABASE_SERVICE_KEY, {
		auth: { autoRefreshToken: false, persistSession: false, detectSessionInUrl: false },
	});
}

export async function insertMessage(supabase: SupabaseClient, msg: InsertMessageInput): Promise<MessageRecord | null> {
	const { data, error } = await supabase
		.from('messages')
		.insert({
			// messages.id has no database default — every writer supplies its own.
			id: getUuidV7(),
			conversation_id: msg.conversation_id,
			content: msg.content,
			sender_type: msg.sender_type,
			is_internal: msg.is_internal ?? false,
		})
		.select()
		.single();

	if (error) {
		log.error('insert_message_failed', { error });
		return null;
	}

	return data as MessageRecord;
}

export async function insertMessageWithId(supabase: SupabaseClient, msg: InsertMessageWithIdInput): Promise<MessageRecord | null> {
	const createdAt =
		msg.created_at === undefined ? undefined : typeof msg.created_at === 'number' ? new Date(msg.created_at).toISOString() : msg.created_at;

	const { data, error } = await supabase
		.from('messages')
		.insert({
			id: msg.id,
			conversation_id: msg.conversation_id,
			content: msg.content,
			sender_type: msg.sender_type,
			sender_id: msg.sender_id ?? null,
			is_internal: msg.is_internal ?? false,
			...(createdAt ? { created_at: createdAt } : {}),
		})
		.select()
		.single();

	if (error) {
		log.error('insert_message_with_id_failed', { error });
		return null;
	}

	return data as MessageRecord;
}

/** Bulk upsert messages in a single PostgREST call (transactional).
 * Idempotent on id: rows already written through by the live message path are skipped,
 * so the idle flush can safely re-send everything still in DO storage. */
export async function bulkInsertMessages(supabase: SupabaseClient, messages: BulkInsertMessageInput[]): Promise<boolean> {
	if (messages.length === 0) {
		return true;
	}

	const rows = messages.map((msg) => {
		const createdAt =
			msg.created_at === undefined
				? undefined
				: typeof msg.created_at === 'number'
					? new Date(msg.created_at).toISOString()
					: msg.created_at;

		return {
			id: msg.id,
			conversation_id: msg.conversation_id,
			content: msg.content,
			sender_type: msg.sender_type,
			sender_id: msg.sender_id ?? null,
			is_internal: msg.is_internal ?? false,
			...(createdAt ? { created_at: createdAt } : {}),
			// Booking messages carry their discriminator + appointment link and the
			// offered-slot payload; ordinary messages leave these columns alone.
			...(msg.metadata ? { metadata: msg.metadata } : {}),
			...(msg.booking_kind ? { booking_kind: msg.booking_kind } : {}),
			// Sent only when true, so every other insert keeps working on a
			// database that predates the column.
			...(msg.is_from_native_app ? { is_from_native_app: true } : {}),
			...(msg.appointment_id ? { appointment_id: msg.appointment_id } : {}),
		};
	});

	const { error } = await supabase.from('messages').upsert(rows, { onConflict: 'id', ignoreDuplicates: true });

	if (error) {
		log.error('bulk_insert_messages_failed', { error });
		return false;
	}

	return true;
}

/** Bulk upsert message attachments in a single PostgREST call (transactional). Idempotent on id. */
export async function bulkInsertAttachments(supabase: SupabaseClient, attachments: BulkInsertAttachmentInput[]): Promise<boolean> {
	if (attachments.length === 0) {
		return true;
	}

	const { error } = await supabase.from('message_attachments').upsert(attachments, { onConflict: 'id', ignoreDuplicates: true });

	if (error) {
		log.error('bulk_insert_attachments_failed', { error });
		return false;
	}

	return true;
}

export async function getMessageByIdWithAttachments(
	supabase: SupabaseClient,
	input: { messageId: string; conversationId: string },
	env: Pick<Env, 'R2_PUBLIC_URL'>,
): Promise<MessageWithAttachments | null> {
	const { data, error } = await supabase
		.from('messages')
		.select(
			`
			id,
			conversation_id,
			content,
			sender_type,
			sender_id,
			metadata,
			is_internal,
			created_at,
			message_attachments (
				id,
				message_id,
				file_path,
				file_name,
				mime_type,
				file_size,
				metadata,
				created_at
			)
		`,
		)
		.eq('id', input.messageId)
		.eq('conversation_id', input.conversationId)
		.maybeSingle();

	if (error) {
		log.error('fetch_message_by_id_failed', { error });
		return null;
	}
	if (!data) return null;

	const base = env.R2_PUBLIC_URL?.replace(/\/$/, '') ?? '';
	const attachments = ((data as { message_attachments?: MessageAttachmentRecord[] }).message_attachments ?? []).map((row) => ({
		...row,
		url: base ? `${base}/${row.file_path}` : row.file_path,
	}));

	return {
		...(data as MessageRecord),
		message_attachments: attachments,
	};
}

/** Atomically create conversation + metadata via Postgres RPC (single transaction). */
export async function insertConversation(
	supabase: SupabaseClient,
	input: InsertConversationInput,
): Promise<InsertConversationResult | null> {
	const script = await getChatbotScriptByToken(supabase, input.widget_token);
	if (!script) {
		log.error('no_active_chatbot_script_for_widget_token', { widget_token: input.widget_token });
		return null;
	}

	const meta = input.metadata;

	const { data, error } = await supabase.rpc('create_conversation_with_metadata', {
		p_conversation_id: input.id,
		p_team_id: script.team_id,
		p_chatbot_script_id: script.id,
		p_visitor_id: input.visitor_id,
		p_ip_address: meta?.ip_address ?? null,
		p_user_agent: meta?.user_agent ?? null,
		p_browser: meta?.browser ?? null,
		p_os: meta?.os ?? null,
		p_device_type: meta?.device_type ?? null,
		p_country: meta?.country ?? null,
		p_city: meta?.city ?? null,
		p_timezone: meta?.timezone ?? null,
		p_referrer_url: meta?.referrer_url ?? null,
		p_utm_source: meta?.utm_source ?? null,
		p_utm_medium: meta?.utm_medium ?? null,
		p_utm_campaign: meta?.utm_campaign ?? null,
		p_custom: meta?.custom ?? {},
	});

	if (error) {
		log.error('create_conversation_with_metadata_failed', { error });
		return null;
	}

	const result = data as CreateConversationRpcResult;
	if (!result?.conversation) {
		log.error('invalid_rpc_response_create_conversation_metadata');
		return null;
	}

	return {
		conversation: result.conversation,
		created: Boolean(result.created),
	};
}

export function escalationConfidenceToSmallint(confidence: number): number {
	return Math.round(Math.min(1, Math.max(0, confidence)) * 100);
}

export function escalationConfidenceFromSmallint(value: number | null): number | null {
	if (value === null) {
		return null;
	}
	return value / 100;
}

/**
 * The conversations table stores the current owner for fast routing.
 * Assignment history is recorded separately in conversation_agents to preserve
 * a complete ownership timeline for auditing and reporting.
 */

/** Load the single active assignment history row, if one exists. */
export async function getActiveAssignmentHistory(
	supabase: SupabaseClient,
	conversationId: string,
): Promise<ConversationAgentHistoryRecord | null> {
	const { data, error } = await supabase
		.from('conversation_agents')
		.select(
			'id, conversation_id, agent_id, assigned_by, assigned_at, unassigned_at, escalation_summary, escalation_reason, escalation_confidence, escalated_at',
		)
		.eq('conversation_id', conversationId)
		.is('unassigned_at', null)
		.maybeSingle();

	if (error) {
		log.error('fetch_active_assignment_history_failed', { error });
		return null;
	}

	return (data as ConversationAgentHistoryRecord | null) ?? null;
}

/** Full ownership timeline for a conversation — used for auditing and analytics. */
export async function getConversationAssignmentHistory(
	supabase: SupabaseClient,
	conversationId: string,
): Promise<ConversationAgentHistoryRecord[]> {
	const { data, error } = await supabase
		.from('conversation_agents')
		.select(
			'id, conversation_id, agent_id, assigned_by, assigned_at, unassigned_at, escalation_summary, escalation_reason, escalation_confidence, escalated_at',
		)
		.eq('conversation_id', conversationId)
		.order('assigned_at', { ascending: true });

	if (error) {
		log.error('fetch_assignment_history_failed', { error });
		return [];
	}

	return (data as ConversationAgentHistoryRecord[]) ?? [];
}

/**
 * Close the active assignment history row by setting unassigned_at.
 * Reassignment and release-to-AI both close the current record before the next state change
 * so the audit trail reflects the exact ownership timeline.
 */
async function closeActiveAssignmentHistory(
	supabase: SupabaseClient,
	conversationId: string,
): Promise<{ closed: boolean; previousAgentId: string | null }> {
	const active = await getActiveAssignmentHistory(supabase, conversationId);
	if (!active) {
		return { closed: false, previousAgentId: null };
	}

	const unassignedAt = new Date().toISOString();
	const { error } = await supabase
		.from('conversation_agents')
		.update({ unassigned_at: unassignedAt })
		.eq('id', active.id)
		.is('unassigned_at', null);

	if (error) {
		log.error('close_active_assignment_history_failed', { error });
		return { closed: false, previousAgentId: active.agent_id };
	}

	return { closed: true, previousAgentId: active.agent_id };
}

async function insertAssignmentHistoryRecord(
	supabase: SupabaseClient,
	input: {
		conversationId: string;
		agentId: string;
		assignedBy: string | null;
		escalation?: EscalationAssignmentMetadata;
	},
): Promise<boolean> {
	const assignedAt = new Date().toISOString();
	const escalatedAt = input.escalation ? assignedAt : null;
	const { error } = await supabase.from('conversation_agents').insert({
		conversation_id: input.conversationId,
		agent_id: input.agentId,
		assigned_by: input.assignedBy,
		assigned_at: assignedAt,
		unassigned_at: null,
		escalation_summary: input.escalation?.updated_summary ?? null,
		escalation_reason: input.escalation?.reason ?? null,
		escalation_confidence: input.escalation ? escalationConfidenceToSmallint(input.escalation.confidence) : null,
		escalated_at: escalatedAt,
	});

	if (error) {
		log.error('insert_assignment_history_failed', { error });
		return false;
	}

	return true;
}

async function isAssignmentAlreadyCurrent(supabase: SupabaseClient, conversationId: string, agentId: string): Promise<boolean> {
	const conversation = await getConversationById(supabase, conversationId);
	if (conversation?.assigned_agent_id !== agentId) {
		return false;
	}

	const active = await getActiveAssignmentHistory(supabase, conversationId);
	return active?.agent_id === agentId;
}

/** Clear pending escalation fields on conversations after assignment history is written. */
export async function clearPendingConversationEscalation(supabase: SupabaseClient, conversationId: string): Promise<void> {
	const { error } = await supabase
		.from('conversations')
		.update({
			escalation_summary: null,
			escalation_reason: null,
			escalation_confidence: null,
			escalated_at: null,
		})
		.eq('id', conversationId);

	if (error) {
		log.error('clear_pending_conversation_escalation_failed', { error });
	}
}

/**
 * The only way a conversation gets an owner: an agent claimed it, or a manager
 * assigned it, from the dashboard. assigned_by records who did it — nothing is
 * routed automatically, so there is no system-initiated counterpart.
 *
 * When the conversation was escalated, pass the escalation metadata so it lands
 * on the ownership row and the pending fields on `conversations` are cleared.
 */
export async function assignConversationToAgentManual(
	supabase: SupabaseClient,
	conversationId: string,
	agentId: string,
	assignedBy: string,
	escalation?: EscalationAssignmentMetadata,
): Promise<AssignConversationAgentResult | null> {
	if (await isAssignmentAlreadyCurrent(supabase, conversationId, agentId)) {
		return { conversation_id: conversationId, assigned_agent_id: agentId, previous_agent_id: null };
	}

	// Reassignment closes the previous ownership record before creating a new one
	// so the audit trail reflects the exact assignment timeline.
	const { previousAgentId } = await closeActiveAssignmentHistory(supabase, conversationId);

	const { error: updateError } = await supabase
		.from('conversations')
		.update({ assigned_agent_id: agentId, assignment_status: 'assigned' })
		.eq('id', conversationId);

	if (updateError) {
		log.error('update_assigned_agent_id_failed', { error: updateError });
		return null;
	}

	const historyRecorded = await insertAssignmentHistoryRecord(supabase, {
		conversationId,
		agentId,
		assignedBy,
		escalation,
	});

	if (!historyRecorded) {
		return null;
	}

	if (escalation) {
		await clearPendingConversationEscalation(supabase, conversationId);
	}

	return { conversation_id: conversationId, assigned_agent_id: agentId, previous_agent_id: previousAgentId };
}

/**
 * Return conversation ownership to the AI workflow.
 * The active human assignment is closed; no new history row is created because
 * the conversation is no longer owned by an agent.
 */
export async function releaseConversationToAi(
	supabase: SupabaseClient,
	conversationId: string,
): Promise<{ released: boolean; previous_agent_id: string | null }> {
	const conversation = await getConversationById(supabase, conversationId);
	if (!conversation) {
		log.error('conversation_not_found_for_release', { conversationId });
		return { released: false, previous_agent_id: null };
	}

	if (!conversation.assigned_agent_id) {
		return { released: true, previous_agent_id: null };
	}

	const previousAgentId = conversation.assigned_agent_id;
	const { closed } = await closeActiveAssignmentHistory(supabase, conversationId);

	if (!closed) {
		log.warn('no_active_assignment_history_row_close_release', { conversationId });
	}

	const { error: updateError } = await supabase
		.from('conversations')
		.update({ assigned_agent_id: null, assignment_status: 'none' })
		.eq('id', conversationId);

	if (updateError) {
		log.error('clear_assigned_agent_id_failed', { error: updateError });
		return { released: false, previous_agent_id: previousAgentId };
	}

	return { released: true, previous_agent_id: previousAgentId };
}

/**
 * Wake a SNOOZED conversation on an inbound customer message, so a reply never
 * lands invisibly in a parked conversation. No-op when it is already open.
 *
 * 'resolved' is deliberately NOT in the filter: resolved is terminal
 * (utils/conversation-lifecycle.ts). A customer message for a resolved
 * conversation gets a brand-new conversation instead of dragging the closed one
 * — which the team has already counted, reported on, and stopped watching —
 * back into the inbox. This was the last writer that could flip a resolved row
 * back to open; nothing else may reintroduce that.
 */
export async function reopenSnoozedConversation(supabase: SupabaseClient, conversationId: string): Promise<void> {
	const { error } = await supabase
		.from('conversations')
		.update({ status: 'open', updated_at: new Date().toISOString() })
		.eq('id', conversationId)
		.eq('status', 'snoozed');

	if (error) {
		log.error('reopen_conversation_failed', { conversationId, error });
	}
}

/**
 * Close a conversation the AI saw through to the end, at the idle timeout.
 *
 * Only for AI-only conversations (isAiOnlyConversation): a chat that reached a
 * human is that person's to close, by hand or by the 7-day cleanup cron. Guarded
 * on status='open' so it can never overwrite a resolve that landed first — the
 * dashboard's Resolve button, or the CSAT rating capture.
 */
export async function resolveIdleConversation(supabase: SupabaseClient, conversationId: string): Promise<boolean> {
	// .select() so the guard above reports whether a row actually flipped:
	// without it the update is write-only and an already-resolved conversation
	// is indistinguishable from a real close, which would leave a duplicate
	// marker in the dashboard thread.
	const { data, error } = await supabase
		.from('conversations')
		.update({ status: 'resolved', updated_at: new Date().toISOString() })
		.eq('id', conversationId)
		.eq('status', 'open')
		.select('id');

	if (error) {
		log.error('resolve_idle_conversation_failed', { conversationId, error });
		return false;
	}

	if ((data?.length ?? 0) > 0) {
		await recordConversationStatusEvent(supabase, conversationId, 'resolved', 'idle_timeout');
	}

	return true;
}

/**
 * Hand a conversation still sitting in the waiting queue back to AI custody.
 *
 * Guarded on 'queued' ON PURPOSE. 'timeout' is not a stuck state that needs
 * normalising — it is the recorded end of a handover that fell back to a
 * ticket, and it is half of what the Unassigned tab matches on
 * (lib/conversations/queries.ts). Resetting it to 'none' moved such a
 * conversation into AI Handled, where nobody is looking for it.
 */
export async function resetQueuedAssignmentStatus(supabase: SupabaseClient, conversationId: string): Promise<boolean> {
	const { error } = await supabase
		.from('conversations')
		.update({ assignment_status: 'none' })
		.eq('id', conversationId)
		.eq('assignment_status', 'queued');

	if (error) {
		log.error('reset_queued_assignment_status_failed', { conversationId, error });
		return false;
	}

	return true;
}

/**
 * Append a conversation lifecycle event — the rows behind the dashboard's
 * "Resolved on …" thread markers and its Activity timeline
 * (public.conversation_status_events).
 *
 * Call it ONLY when the state genuinely changed; every caller here proves that
 * from its own guarded UPDATE, so a repeat of an escalation or a close that
 * moved nothing leaves no second entry. Never fatal: a missing entry is a
 * cosmetic loss, while throwing would abort the transition that actually
 * matters.
 */
export async function recordConversationStatusEvent(
	supabase: SupabaseClient,
	conversationId: string,
	status: 'resolved' | 'reopened' | 'escalated' | 'timed_out',
	source: 'idle_timeout' | 'csat_rating' | 'idle_cron' | 'escalation' | 'agent_timeout' | 'ticket_created' | 'agent_reply',
	actorId?: string | null,
): Promise<void> {
	const { error } = await supabase.from('conversation_status_events').insert({
		conversation_id: conversationId,
		status,
		source,
		...(actorId ? { actor_id: actorId } : {}),
	});

	if (error) {
		log.error('record_conversation_status_event_failed', { conversationId, status, source, error });
	}
}

/** What the chat worker needs to know about a conversation to authorise an agent's reply. */
export type ConversationRouting = {
	teamId: string;
	/** conversations.kind: 'message' | 'comment' | 'story'. */
	kind: string;
	status: string;
};

/** The conversation's team, kind and status, or null when it cannot be read (missing, or a database error). */
export async function getConversationRouting(supabase: SupabaseClient, conversationId: string): Promise<ConversationRouting | null> {
	const { data, error } = await supabase.from('conversations').select('team_id, kind, status').eq('id', conversationId).maybeSingle();
	if (error) {
		log.error('fetch_conversation_routing_failed', { conversationId, error });
		return null;
	}
	if (!data) return null;
	return { teamId: data.team_id as string, kind: (data.kind as string | null) ?? 'message', status: data.status as string };
}

/**
 * Close a COMMENT conversation because an agent's public reply was posted.
 * Guarded on kind and on the conversation still being live, so a second reply (or a
 * conversation someone already resolved) changes nothing and leaves no second
 * marker. Sends nothing to the customer — closing is silent. Returns whether this
 * call is the one that resolved it.
 */
export async function resolveCommentAfterAgentReply(supabase: SupabaseClient, conversationId: string, agentId: string | null): Promise<boolean> {
	const { data, error } = await supabase
		.from('conversations')
		.update({ status: 'resolved', assigned_agent_id: null, assignment_status: 'none', updated_at: new Date().toISOString() })
		.eq('id', conversationId)
		.eq('kind', 'comment')
		.in('status', ['open', 'snoozed'])
		.select('id');
	if (error) {
		log.error('resolve_comment_after_reply_failed', { fn: 'resolveCommentAfterAgentReply', conversationId, error });
		return false;
	}
	if (!data || data.length === 0) return false;
	await recordConversationStatusEvent(supabase, conversationId, 'resolved', 'agent_reply', agentId);
	return true;
}

/** The custody columns that decide who owns a conversation's ending. */
export type ConversationCustodyState = CsatState & {
	status: string;
	ai_enabled: boolean | null;
	assignment_status: string | null;
	assigned_agent_id: string | null;
	escalated_at: string | null;
};

/**
 * True when NOTHING but the AI has ever touched this conversation: still open,
 * still AI-answered, never queued, never claimed, never escalated. `escalated_at`
 * is what keeps it honest after the fact — a conversation a human handled and
 * then let go is released back to assignment_status 'none' with no agent, and
 * would otherwise read as AI-only.
 *
 * The dividing line for both post-chat behaviours: the idle CSAT request, and
 * the idle timeout resolving the conversation instead of leaving it open.
 */
export function isAiOnlyConversation(row: ConversationCustodyState): boolean {
	return (
		row.status === 'open' &&
		row.ai_enabled === true &&
		row.assignment_status === 'none' &&
		!row.assigned_agent_id &&
		!row.escalated_at
	);
}

/**
 * True when the AI owns how this conversation ends — the dividing line for the
 * post-chat ladder (follow-up nudge, idle CSAT, idle close).
 *
 * Two shapes qualify. An AI-only conversation (isAiOnlyConversation). And one
 * whose handover fell back to a ticket ('timeout') with nobody on it: the AI
 * answers there again (utils/handover-state), so it is the AI that asks "anything
 * else?", requests the rating and closes the chat once it goes quiet — otherwise
 * that customer is never rated and the chat ages in Unassigned for 7 days.
 * An agent can still claim it from Unassigned, which takes it out of this set.
 */
export function isAiOwnedEnding(row: ConversationCustodyState): boolean {
	if (isAiOnlyConversation(row)) return true;
	return row.status === 'open' && row.ai_enabled === true && row.assignment_status === 'timeout' && !row.assigned_agent_id;
}

/**
 * Read the custody + CSAT columns the ChatRoom's post-chat alarms run on.
 * Returns null for a missing row AND for a failed read — callers treat both as
 * "don't act", which is the safe outcome for every branch that uses this.
 */
export async function getConversationCustodyState(
	supabase: SupabaseClient,
	conversationId: string,
): Promise<ConversationCustodyState | null> {
	const { data, error } = await supabase
		.from('conversations')
		.select('status, ai_enabled, assignment_status, assigned_agent_id, escalated_at, csat_requested_at, csat_rating')
		.eq('id', conversationId)
		.maybeSingle();

	if (error) {
		log.error('read_conversation_custody_state_failed', { conversationId, error });
		return null;
	}

	return (data as ConversationCustodyState | null) ?? null;
}

/**
 * Store (or clear) the visitor's like/dislike on one bot message.
 * `messages.rating`: 1 = like, -1 = dislike, null = cleared / not rated.
 *
 * Scoped by conversation so a session can only rate its own messages, and only
 * bot replies are rateable. Returns false when no row matched — the caller
 * treats that as "the write-through has not landed yet" and retries once.
 */
export async function setMessageRating(
	supabase: SupabaseClient,
	{ messageId, conversationId, rating }: { messageId: string; conversationId: string; rating: 1 | -1 | null },
): Promise<boolean> {
	const { data, error } = await supabase
		.from('messages')
		.update({ rating })
		.eq('id', messageId)
		.eq('conversation_id', conversationId)
		.eq('sender_type', 'bot')
		.select('id');

	if (error) {
		log.error('set_message_rating_failed', { messageId, error });
		return false;
	}

	return (data?.length ?? 0) > 0;
}

export async function updateConversationAssignmentStatus(
	supabase: SupabaseClient,
	conversationId: string,
	assignmentStatus: AssignmentStatus,
): Promise<boolean> {
	const { error } = await supabase.from('conversations').update({ assignment_status: assignmentStatus }).eq('id', conversationId);

	if (error) {
		log.error('update_assignment_status_failed', { error });
		return false;
	}

	return true;
}

/**
 * Credit-ledger row for an AI model call made by this worker (widget/channel
 * replies). Mirrors the dashboard's lib/ai/credits.ts semantics: 1 credit per
 * customer-visible AI response; auxiliary calls (intent_preprocess) are
 * logged with credits=0 so token consumption stays auditable without
 * double-billing. The action names the exact call purpose — never a generic
 * bucket. total_tokens is a DB-generated column. Best-effort — a metering
 * failure must never block the reply.
 */
export async function logCreditUsageToLedger(
	supabase: SupabaseClient,
	input: {
		orgId: string;
		teamId?: string | null;
		conversationId?: string | null;
		action?: 'chat_reply' | 'voice_reply' | 'review_reply' | 'intent_preprocess' | 'knowledge_extraction';
		credits?: number;
		inputTokens?: number;
		outputTokens?: number;
		thinkingTokens?: number;
		aiModel?: string | null;
		aiFamily?: string | null;
		metadata?: Record<string, unknown>;
	},
): Promise<void> {
	const { error } = await supabase.from('credit_usage').insert({
		org_id: input.orgId,
		team_id: input.teamId ?? null,
		conversation_id: input.conversationId ?? null,
		action: input.action ?? 'chat_reply',
		credits: input.credits ?? 1,
		input_tokens: input.inputTokens ?? 0,
		output_tokens: input.outputTokens ?? 0,
		thinking_tokens: input.thinkingTokens ?? 0,
		ai_model: input.aiModel ?? null,
		ai_family: input.aiFamily ?? null,
		metadata: input.metadata ?? {},
	});

	if (error) {
		log.error('log_credit_usage_failed', { error });
	}
}

/**
 * Open conversations currently owned by an agent. Used to fan out
 * agent_presence events to the affected chat rooms when the agent's
 * presence socket connects or disconnects.
 */
export async function getOpenConversationIdsForAgent(supabase: SupabaseClient, agentId: string): Promise<string[]> {
	const { data, error } = await supabase.from('conversations').select('id').eq('assigned_agent_id', agentId).eq('status', 'open');

	if (error) {
		log.error('fetch_open_conversations_for_agent_failed', { agentId, error });
		return [];
	}

	return (data ?? []).map((row) => row.id as string);
}

export async function getChatbotScriptByToken(supabase: SupabaseClient, widgetToken: string): Promise<ChatbotScriptRecord | null> {
	const { data, error } = await supabase
		.from('chatbot_scripts')
		.select(
			`
    id, team_id, name, description, widget_token, allowed_domains,
    is_active, admin_blocked, appearance, white_label,
    teams!inner (
      id, name, status, is_active, channels_enabled, ai_agent_type, agent_runtime_config,
      organizations!inner (
        id, org_plan_id, stripe_whitelabel_subscription_id
      )
    )
  `,
		)
		.eq('widget_token', widgetToken)
		.eq('is_active', true)
		.eq('teams.is_active', true)
		.eq('teams.status', 'ACTIVE')
		// Business-wide channel kill switch. When the tenant turns channels off in
		// Settings → Profile → Business overview the token stops resolving, so
		// routes/widget-config.ts falls back to is_widget_enabled: false and the
		// widget never renders for end users.
		.eq('teams.channels_enabled', true)
		// Org-wide kill switch. `organizations.is_deleted` is set when the org
		// owner deletes their account (dashboard lib/org/deletion.ts), which also
		// closes the teams — so this is belt-and-braces on the team gates above.
		// It is the flag that survives, though: a team row could be reactivated
		// by hand, the org flag is the one the whole dashboard keys off.
		.eq('teams.organizations.is_deleted', false)
		.maybeSingle();

	if (error) {
		log.error('fetch_chatbot_script_failed', { error });
		return null;
	}

	return data as ChatbotScriptRecord | null;
}

/**
 * Serve-time boolean plan permission: the plan's own assignment when it has
 * one, otherwise the permission's catalog default. Mirrors the dashboard's
 * plan-limit read (lib/plans/limits.ts) — keep the two in sync. Fails CLOSED:
 * any error resolves to false, so a database hiccup never hands out a paid
 * feature.
 */
async function isPlanPermissionEnabled(
	supabase: SupabaseClient,
	planId: string | null | undefined,
	permissionCode: string,
): Promise<boolean> {
	if (!planId) return false;

	const { data: assignment, error } = await supabase
		.from('plan_permissions_assignment')
		.select('limit_value')
		.eq('plan_id', planId)
		.eq('permission_code', permissionCode)
		.eq('is_active', true)
		.maybeSingle();

	if (error) {
		log.error('check_plan_permission_failed', { permissionCode, error });
		return false;
	}
	if (assignment) {
		return String(assignment.limit_value ?? '').toLowerCase() === 'true';
	}

	const { data: permission } = await supabase
		.from('plan_permissions')
		.select('default_value')
		.eq('permission_code', permissionCode)
		.eq('is_active', true)
		.maybeSingle();

	return String(permission?.default_value ?? 'false').toLowerCase() === 'true';
}

/**
 * Serve-time whitelabel entitlement for a plan: the `whitelabel_enabled` plan
 * permission (Scale/Enterprise seed it true; default false). Mirrors the
 * dashboard's isWhitelabelIncludedInPlan (lib/plans/whitelabel.ts) — keep the
 * two in sync. The add-on subscription short-circuit
 * (organizations.stripe_whitelabel_subscription_id) is checked by the caller
 * from the already-fetched org row.
 */
export async function isWhitelabelIncludedInPlan(supabase: SupabaseClient, planId: string | null | undefined): Promise<boolean> {
	return isPlanPermissionEnabled(supabase, planId, 'whitelabel_enabled');
}

/**
 * Serve-time AI Voice entitlement for a plan: the `ai_voice_enabled` plan
 * permission (dashboard key `aiVoice`, see lib/plans/limits.ts). Gates the
 * widget's header call button and the /widget/live-token mint — a downgraded
 * org loses voice at the next config read even though teams.ai_agent_type
 * still says VOICE.
 */
export async function isVoiceIncludedInPlan(supabase: SupabaseClient, planId: string | null | undefined): Promise<boolean> {
	return isPlanPermissionEnabled(supabase, planId, 'ai_voice_enabled');
}

/**
 * Serve-time booking entitlement for a plan: the `smart_booking_enabled` plan
 * permission (dashboard key `smartBooking`, see lib/plans/entitlements.ts).
 * Gates whether the AI offers appointment times — a downgraded org stops
 * booking at the next config read even though teams.is_booking_enabled is
 * still on. Fails CLOSED like every serve-time plan permission.
 */
export async function isBookingIncludedInPlan(supabase: SupabaseClient, planId: string | null | undefined): Promise<boolean> {
	return isPlanPermissionEnabled(supabase, planId, 'smart_booking_enabled');
}

export async function getConversationWithTeam(supabase: SupabaseClient, conversationId: string): Promise<ConversationLookupRecord | null> {
	return getConversationById(supabase, conversationId);
}

export async function createAttachmentMessage(
	supabase: SupabaseClient,
	input: {
		conversation_id: string;
		content: string;
		sender_type: MessageSenderType;
		/** Pre-generated when the caller needs the id before the row exists (e.g. to key an upload). */
		id?: string;
		metadata?: Record<string, unknown>;
	},
): Promise<MessageRecord | null> {
	const { data, error } = await supabase
		.from('messages')
		.insert({
			// messages.id has no database default — every writer supplies its own.
			id: input.id ?? getUuidV7(),
			conversation_id: input.conversation_id,
			sender_type: input.sender_type,
			sender_id: null,
			content: input.content,
			metadata: input.metadata ?? {},
			is_internal: false,
		})
		.select()
		.single();

	if (error) {
		log.error('create_attachment_message_failed', { error });
		return null;
	}

	return data as MessageRecord;
}

export async function deleteMessageById(supabase: SupabaseClient, messageId: string): Promise<boolean> {
	const { error } = await supabase.from('messages').delete().eq('id', messageId);
	if (error) {
		log.error('delete_message_failed', { error });
		return false;
	}
	return true;
}

export async function insertMessageAttachment(
	supabase: SupabaseClient,
	input: {
		message_id: string;
		file_path: string;
		file_name: string;
		mime_type: string;
		file_size: number;
		metadata: Record<string, unknown>;
	},
): Promise<MessageAttachmentRecord | null> {
	const { data, error } = await supabase
		.from('message_attachments')
		.insert({
			message_id: input.message_id,
			file_path: input.file_path,
			file_name: input.file_name,
			mime_type: input.mime_type,
			file_size: input.file_size,
			metadata: input.metadata,
		})
		.select()
		.single();

	if (error) {
		log.error('insert_message_attachment_failed', { error });
		return null;
	}

	return data as MessageAttachmentRecord;
}

export async function getMessageAttachments(supabase: SupabaseClient, conversationId: string): Promise<ConversationAttachmentRow[]> {
	const { data, error } = await supabase
		.from('message_attachments')
		.select(
			`
            id,
            message_id,
            file_path,
            file_name,
            mime_type,
            file_size,
            metadata,
            created_at,
            messages!inner (
                id,
                conversation_id,
                content,
                sender_type,
                sender_id,
                metadata,
                is_internal,
                created_at
            )
        `,
		)
		.eq('messages.conversation_id', conversationId)
		.order('created_at', { ascending: true });

	if (error) {
		log.error('fetch_message_attachments_failed', { error });
		return [];
	}

	return (data ?? []).flatMap((row) => {
		const message = (row as { messages: MessageRecord | MessageRecord[] }).messages;
		const messageRecord = Array.isArray(message) ? message[0] : message;
		if (!messageRecord) {
			return [];
		}

		return [
			{
				message: messageRecord,
				attachment: {
					id: row.id as string,
					message_id: row.message_id as string,
					file_path: row.file_path as string,
					file_name: row.file_name as string,
					mime_type: row.mime_type as string,
					file_size: row.file_size as number,
					metadata: (row.metadata as Record<string, unknown>) ?? {},
					created_at: row.created_at as string,
				},
			},
		];
	});
}

/** Recent public messages for escalation context and AI prompts (oldest first). */
export async function getRecentConversationMessages(
	supabase: SupabaseClient,
	conversationId: string,
	limit = 12,
): Promise<MessageRecord[]> {
	const { data, error } = await supabase
		.from('messages')
		.select('id, conversation_id, content, sender_type, sender_id, metadata, is_internal, created_at')
		.eq('conversation_id', conversationId)
		.eq('is_internal', false)
		.order('created_at', { ascending: false })
		.limit(limit);

	if (error) {
		log.error('fetch_recent_messages_failed', { error });
		return [];
	}

	return ((data as MessageRecord[]) ?? []).reverse();
}

export type ConversationMemoryRecord = {
	conversation_id: string;
	summary: string;
	created_at: string;
	updated_at: string;
	message_count: number;
};

export async function getConversationMemoryFromSupabase(
	supabase: SupabaseClient,
	conversationId: string,
): Promise<ConversationMemoryRecord | null> {
	const { data, error } = await supabase
		.from('conversation_memory')
		.select('conversation_id, summary, created_at, updated_at, message_count')
		.eq('conversation_id', conversationId)
		.maybeSingle();

	if (error) {
		log.error('fetch_conversation_memory_failed', { error });
		return null;
	}

	return (data as ConversationMemoryRecord | null) ?? null;
}

export async function upsertConversationMemoryToSupabase(
	supabase: SupabaseClient,
	conversationId: string,
	memory: { summary: string; messageCount: number; lastUpdatedAt: number; createdAt?: string },
): Promise<boolean> {
	const updatedAt = new Date(memory.lastUpdatedAt).toISOString();
	const existing = await getConversationMemoryFromSupabase(supabase, conversationId);

	if (existing) {
		const { error } = await supabase
			.from('conversation_memory')
			.update({
				summary: memory.summary,
				message_count: memory.messageCount,
				updated_at: updatedAt,
			})
			.eq('conversation_id', conversationId);

		if (error) {
			log.error('update_conversation_memory_failed', { error });
			return false;
		}

		return true;
	}

	const createdAt = memory.createdAt ?? updatedAt;
	const { error } = await supabase.from('conversation_memory').insert({
		conversation_id: conversationId,
		summary: memory.summary,
		message_count: memory.messageCount,
		created_at: createdAt,
		updated_at: updatedAt,
	});

	if (error) {
		log.error('insert_conversation_memory_failed', { error });
		return false;
	}

	return true;
}

export async function getConversationById(supabase: SupabaseClient, conversationId: string): Promise<ConversationLookupRecord | null> {
	const { data, error } = await supabase
		.from('conversations')
		.select(
			'id, team_id, chatbot_script_id, visitor_id, contact_id, assigned_agent_id, guest_email, status, channel, kind, thread_ref, metadata, csat_requested_at, csat_rating',
		)
		.eq('id', conversationId)
		.maybeSingle();

	if (error) {
		log.error('fetch_conversation_failed', { error });
		return null;
	}

	return (data as ConversationLookupRecord | null) ?? null;
}

/**
 * Load who currently owns message routing for a conversation.
 *
 * Current owner is read from conversations.assigned_agent_id for fast lookups.
 * Do not query conversation_agents for routing — that table is the audit timeline.
 *
 *   null     → AI handles incoming user messages
 *   non-null → assigned human agent handles incoming user messages
 */
export async function getConversationAssignmentState(
	supabase: SupabaseClient,
	conversationId: string,
): Promise<ConversationAssignmentState> {
	const { data, error } = await supabase
		.from('conversations')
		.select('id, team_id, assigned_agent_id')
		.eq('id', conversationId)
		.maybeSingle();

	if (error) {
		log.error('fetch_conversation_assignment_failed', { error });
		return { status: 'error' };
	}

	if (!data) {
		log.error('conversation_not_found_for_assignment_lookup', { conversationId });
		return { status: 'error' };
	}

	const assignedAgentId = data.assigned_agent_id;
	const teamId = data.team_id;
	if (assignedAgentId) {
		return { status: 'assigned', agentId: assignedAgentId, teamId: teamId };
	}

	return { status: 'unassigned' };
}

/** Resolve agent display label from user_profile, falling back to DEFAULT_AGENT_DISPLAY_NAME. */
export async function getAgentDisplayName(supabase: SupabaseClient, agentId: string): Promise<string> {
	const { data, error } = await supabase.from('user_profile').select('display_name').eq('id', agentId).maybeSingle();

	if (error) {
		log.error('fetch_agent_display_name_failed', { error });
		return DEFAULT_AGENT_DISPLAY_NAME;
	}

	const displayName = data?.display_name?.trim();
	return displayName || DEFAULT_AGENT_DISPLAY_NAME;
}

/**
 * Safety cap for the whole-KB retrieval pass. While per-team knowledge bases are
 * small this comfortably covers everything; when a team outgrows it the right
 * move is a full-text search recall path, not a bigger blanket fetch. A hit on
 * this cap is logged (never silently truncated) so it is visible in logs.
 */
export const WHOLE_KB_CHUNK_LIMIT = 300;

/**
 * Fetch ALL approved knowledge chunks for a team (no content_type filter).
 *
 * This is the whole-KB retrieval pass. We no longer have vector embeddings, so
 * recall cannot depend on semantic search. Instead the classified content_type
 * is treated purely as an ordering HINT (its chunks lead — see the answer
 * engine), while every other approved chunk is still included so an answer that
 * lives under a different label (e.g. park timings on a website page vs. an
 * `faq` document) is never unreachable.
 */
export async function getAllApprovedKnowledgeChunks(supabase: SupabaseClient, { teamId }: { teamId: string }): Promise<KnowledgeChunk[]> {
	log.info('fetching_all_approved_knowledge_chunks_whole_kb_pass', { teamId });
	const { data, error } = await supabase
		.from('knowledge_document_chunks')
		.select('id, content, image_url, cta_url, extracted_content_type, doc_tag')
		.eq('team_id', teamId)
		.eq('is_active', true)
		.eq('is_deleted', false)
		.eq('approval_status', 'APPROVED')
		// Platform switch: false = taken off the air by an operator (admin app).
		.eq('is_admin_approved', true)
		.order('created_at', { ascending: false })
		.limit(WHOLE_KB_CHUNK_LIMIT);

	if (error) {
		log.error('fetch_all_approved_knowledge_chunks_failed', { error });
		return [];
	}

	const rows = (data as unknown as KnowledgeChunk[]) ?? [];
	if (rows.length >= WHOLE_KB_CHUNK_LIMIT) {
		log.warn('whole_kb_fetch_hit_chunk_cap_some_chunks_omitted', {
			teamId,
			cap: WHOLE_KB_CHUNK_LIMIT,
		});
	}

	return rows.map((chunk) => ({
		...chunk,
		content: chunk.content ?? undefined,
	}));
}

export async function getKnowledgeChunksBasedOnContentType(
	supabase: SupabaseClient,
	{
		teamId,
		contentType,
	}: {
		teamId: string;
		contentType: string;
	},
): Promise<KnowledgeChunk[]> {
	log.info('fetching_knowledge_chunks_based_on_content_type', { teamId, contentType });
	const { data, error } = await supabase
		.from('knowledge_document_chunks')
		.select('id, content, image_url, cta_url, extracted_content_type, doc_tag')
		.eq('team_id', teamId)
		.eq('is_active', true)
		.eq('is_deleted', false)
		.eq('approval_status', 'APPROVED')
		// Platform switch: false = taken off the air by an operator (admin app).
		.eq('is_admin_approved', true)
		.eq('extracted_content_type', contentType)
		.order('created_at', { ascending: false });

	if (error) {
		log.error('fetch_knowledge_chunks_based_content_type_failed', { error });
		return [];
	}
	log.info('knowledge_chunks_based_on_content_type', { data });
	return (
		(data as unknown as KnowledgeChunk[]).map((chunk) => ({
			...chunk,
			content: chunk.content ?? undefined,
		})) ?? []
	);
}

/** A keyword-search hit — a KnowledgeChunk plus its BM25-style rank. */
export type KeywordChunkHit = KnowledgeChunk & { rank: number };

/**
 * Full-text keyword search (the keyword half of hybrid retrieval), backed by
 * the `keyword_search_knowledge_chunks` RPC. Catches exact terms embeddings
 * blur ("weekday", "AED 199", product names). Best-effort: if the RPC is not
 * deployed yet, returns [] so hybrid degrades to vector-only.
 */
export async function keywordSearchChunks(
	supabase: SupabaseClient,
	teamId: string,
	query: string,
	matchCount = 20,
): Promise<KeywordChunkHit[]> {
	const trimmed = query.trim();
	if (!trimmed) return [];
	const { data, error } = await supabase.rpc('keyword_search_knowledge_chunks', {
		p_team_id: teamId,
		p_query: trimmed,
		p_match_count: matchCount,
	});
	if (error) {
		log.error('keyword_search_knowledge_chunks_failed_hybrid_vector_only', { message: error.message });
		return [];
	}
	if (!Array.isArray(data)) return [];
	return data
		.map((row): KeywordChunkHit | null => {
			if (!row || typeof row !== 'object') return null;
			const r = row as Record<string, unknown>;
			if (typeof r.id !== 'string' || typeof r.content !== 'string') return null;
			return {
				id: r.id,
				content: r.content,
				cta_url: typeof r.cta_url === 'string' ? r.cta_url : undefined,
				image_url: typeof r.image_url === 'string' ? r.image_url : undefined,
				extracted_content_type: typeof r.extracted_content_type === 'string' ? r.extracted_content_type : undefined,
				doc_tag: typeof r.doc_tag === 'string' ? r.doc_tag : undefined,
				rank: typeof r.rank === 'number' ? r.rank : 0,
			};
		})
		.filter((hit): hit is KeywordChunkHit => hit !== null);
}

/** An active Upsell/Offer (PROMO) the AI may surface to the customer. */
export type TeamOffer = {
	title: string;
	description: string | null;
	price: string | null;
	startDate: string | null;
	endDate: string | null;
	imageUrl: string | null;
	ctaLabel: string | null;
	ctaUrl: string | null;
	terms: string | null;
	heading: string | null;
	subheading: string | null;
	type: 'upsell' | 'offer' | null;
};

/** A standalone action button from the Knowledge Base → CTAs tab. */
export type TeamCta = {
	label: string;
	url: string;
	/** Owner's "when to show" hint — tells the model when the button is relevant. */
	contextHint: string | null;
};

/**
 * Fetch the team's active standalone CTA buttons (doc_tag CTA_LINK — the
 * Knowledge Base → CTAs tab). Pure action-button metadata: label + target URL
 * + "when to show" hint, saved by the dashboard into the same
 * knowledge_document_chunks table. Deliberately excluded from RAG retrieval;
 * they feed the Action Buttons prompt block instead.
 */
export async function getActiveCtasForTeam(supabase: SupabaseClient, teamId: string): Promise<TeamCta[]> {
	const { data, error } = await supabase
		.from('knowledge_document_chunks')
		.select('cta_url, display_data')
		.eq('team_id', teamId)
		.eq('doc_tag', 'CTA_LINK')
		.eq('is_active', true)
		.eq('is_deleted', false)
		.eq('approval_status', 'APPROVED')
		// Platform switch: false = taken off the air by an operator (admin app).
		.eq('is_admin_approved', true)
		.limit(20);

	if (error) {
		log.error('fetch_active_ctas_failed', { error });
		return [];
	}

	type CtaRow = {
		cta_url: string | null;
		display_data: { label?: string; contextHint?: string } | null;
	};

	return ((data ?? []) as CtaRow[])
		.map((row) => ({
			label: row.display_data?.label?.trim() ?? '',
			url: row.cta_url?.trim() ?? '',
			contextHint: row.display_data?.contextHint?.trim() || null,
		}))
		.filter((cta) => cta.label && cta.url);
}

/**
 * Fetch the team's currently-active offers/upsells (doc_tag IN PROMO, UPSELL).
 * Filters the schedule window in SQL: end_date >= today AND start_date <= today (NULL =
 * unbounded). Mirrors the Next.js answer-engine offers query so both runtimes
 * surface the same offers. Metadata lives in the `offer` JSONB; dates are the
 * top-level start_date/end_date columns.
 */
export async function getActiveOffersForTeam(supabase: SupabaseClient, teamId: string): Promise<TeamOffer[]> {
	const today = new Date().toISOString().slice(0, 10);
	const { data, error } = await supabase
		.from('knowledge_document_chunks')
		.select('doc_tag, uploaded_content, offer, image_url, start_date, end_date')
		.eq('team_id', teamId)
		// Offers (PROMO) and upsells (UPSELL) both feed the OFFERS block.
		.in('doc_tag', ['PROMO', 'UPSELL'])
		.eq('is_active', true)
		.eq('is_deleted', false)
		.eq('approval_status', 'APPROVED')
		// Platform switch: false = taken off the air by an operator (admin app).
		.eq('is_admin_approved', true)
		.or(`end_date.is.null,end_date.gte.${today}`)
		.or(`start_date.is.null,start_date.lte.${today}`)
		.limit(20);

	if (error) {
		log.error('fetch_active_offers_failed', { error });
		return [];
	}

	type OfferRow = {
		doc_tag: string | null;
		uploaded_content: { title?: string; desc?: string } | null;
		offer: {
			price?: string | null;
			ctaLabel?: string | null;
			ctaUrl?: string | null;
			terms?: string | null;
			heading?: string | null;
			subheading?: string | null;
			type?: 'upsell' | 'offer' | null;
		} | null;
		image_url: string | null;
		start_date: string | null;
		end_date: string | null;
	};

	return ((data ?? []) as OfferRow[])
		.map((row) => {
			const cj = row.uploaded_content ?? {};
			const o = row.offer ?? {};
			// The doc_tag is authoritative (UPSELL → upsell, PROMO → offer);
			// fall back to the legacy offer.type only if the tag is neither.
			const type: 'upsell' | 'offer' | null =
				row.doc_tag === 'UPSELL'
					? 'upsell'
					: row.doc_tag === 'PROMO'
						? 'offer'
						: o.type === 'offer'
							? 'offer'
							: o.type === 'upsell'
								? 'upsell'
								: null;
			return {
				title: cj.title ?? '',
				description: cj.desc ?? null,
				price: o.price ?? null,
				startDate: row.start_date ?? null,
				endDate: row.end_date ?? null,
				imageUrl: row.image_url ?? null,
				ctaLabel: o.ctaLabel ?? null,
				ctaUrl: o.ctaUrl ?? null,
				terms: o.terms ?? null,
				heading: o.heading ?? null,
				subheading: o.subheading ?? null,
				type,
			};
		})
		.filter((offer) => offer.title);
}
