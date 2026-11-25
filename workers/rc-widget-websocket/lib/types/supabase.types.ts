import type { MessageSenderType } from '../constants/chat-room.constants';
import type { ConversationMetadataInput } from './chat-room.types';

export type MessageRecord = {
	id: string;
	conversation_id: string;
	content: string;
	sender_type: MessageSenderType;
	sender_id: string | null;
	metadata: Record<string, unknown>;
	is_internal: boolean;
	created_at: string;
};

export type MessageAttachmentRecord = {
	id: string;
	message_id: string;
	file_path: string;
	file_name: string;
	mime_type: string;
	file_size: number;
	metadata: Record<string, unknown>;
	created_at: string;
};

export type ConversationAttachmentRow = {
	message: MessageRecord;
	attachment: MessageAttachmentRecord;
};

export type InsertMessageInput = {
	conversation_id: string;
	content: string;
	sender_type: MessageSenderType;
	is_internal?: boolean;
};

export type InsertMessageWithIdInput = InsertMessageInput & {
	id: string;
	created_at?: number | string;
	sender_id?: string | null;
};

export type BulkInsertMessageInput = InsertMessageWithIdInput & {
	sender_id: string | null;
	is_internal: boolean;
	/** Only ever true on a message typed in the provider's own app; omitted/false = column default. */
	is_from_native_app?: boolean;
	/** Only ever set on booking messages; omitted = column left at its default. */
	metadata?: Record<string, unknown>;
	booking_kind?: string | null;
	appointment_id?: string | null;
};

export type MessageAttachmentWithUrl = MessageAttachmentRecord & { url: string };

export type MessageWithAttachments = MessageRecord & {
	message_attachments: MessageAttachmentWithUrl[];
};

export type BulkInsertAttachmentInput = {
	// id/created_at have no DB defaults (lib/db/schema.ts messageAttachments) — callers must supply both
	id: string;
	message_id: string;
	file_path: string;
	file_name: string;
	mime_type: string;
	file_size: number;
	metadata: Record<string, unknown>;
	created_at: string;
};

/** Human handoff lifecycle — separate from conversation status (open/resolved/closed). */
export type AssignmentStatus = 'none' | 'queued' | 'assigned' | 'timeout';

export type ConversationRecord = {
	id: string;
	team_id: string;
	chatbot_script_id: string;
	visitor_id: string;
	status: string;
	assigned_agent_id: string | null;
	assignment_status?: AssignmentStatus;
	contact_id?: string | null;
};

export type ConversationLookupRecord = {
	id: string;
	team_id: string;
	chatbot_script_id: string;
	visitor_id: string;
	contact_id: string | null;
	assigned_agent_id: string | null;
	guest_email: string | null;
	/** 'open' | 'snoozed' | 'resolved' — free text in the DB, not an enum.
	 *  'resolved' is TERMINAL: see utils/conversation-lifecycle.ts. */
	status: string;
	/** 'web' for the widget, otherwise the messaging provider ('whatsapp', …).
	 *  Carried onto the replacement conversation when a customer writes to a
	 *  resolved one. */
	channel: string;
	/** 'message' | 'comment' | 'story' (conversations.kind). Carried onto the
	 *  replacement conversation. */
	kind: 'message' | 'comment' | 'story';
	/** The provider thread (conversations.thread_ref); null for the web widget. */
	thread_ref: string | null;
	/** Conversation-level jsonb (labels, channel threadRef, …). */
	metadata: Record<string, unknown> | null;
	/** Set when a CSAT request went out; with a NULL rating it means "awaiting
	 *  the reply", which keeps a resolved conversation loadable in the widget. */
	csat_requested_at: string | null;
	csat_rating: number | null;
};

/** Escalation context recorded on the conversation_agents ownership row. */
export type EscalationAssignmentMetadata = {
	updated_summary: string;
	confidence: number;
	reason: string;
	/** Configured trigger words this message matched (deterministic escalation
	 *  only; absent for model-judged ones). Carried through the queue so a ticket
	 *  raised later can record WHY on tickets.metadata.triggerWords, which the
	 *  dashboard's ticket detail renders as its "AI Trigger" chip. */
	trigger_words?: string[];
	/** Set when a ticket was ALREADY raised at escalation time (behaviour
	 *  escalation raises one up front). Every downstream path that would open a
	 *  ticket — the no-agents branch and the queue watchdog's wait timeout — must
	 *  reuse this one instead, or a single complaint ends up with two tickets. */
	raised_ticket?: { id: string; reference: string | null };
};

/**
 * Routing ownership for a conversation.
 * - assigned: a human agent owns the conversation (assigned_agent_id is set)
 * - unassigned: the AI workflow owns the conversation (assigned_agent_id is null)
 * - error: assignment state could not be loaded
 */
export type ConversationAssignmentState =
	| { status: 'assigned'; agentId: string; teamId: string }
	| { status: 'unassigned' }
	| { status: 'error' };

export type InsertConversationInput = {
	id: string;
	visitor_id: string;
	widget_token: string;
	metadata?: ConversationMetadataInput;
};

export type InsertConversationResult = {
	conversation: ConversationRecord;
	created: boolean;
};

export type CreateConversationRpcResult = {
	conversation: ConversationRecord;
	created: boolean;
};

export type AssignConversationAgentResult = {
	conversation_id: string;
	assigned_agent_id: string;
	/** Agent who owned the conversation before this assignment, if any. */
	previous_agent_id: string | null;
};

/**
 * One row in the conversation_agents ownership timeline.
 * Active rows have unassigned_at IS NULL; closed rows preserve audit history.
 */
export type ConversationAgentHistoryRecord = {
	id: string;
	conversation_id: string;
	agent_id: string;
	assigned_by: string | null;
	assigned_at: string;
	unassigned_at: string | null;
	escalation_summary: string | null;
	escalation_reason: string | null;
	/** Stored as 0–100 in Postgres; use escalationConfidenceFromSmallint to decode. */
	escalation_confidence: number | null;
	escalated_at: string | null;
};

export type ChatbotScriptRecord = {
	id: string;
	team_id: string;
	visitor_id: string;
	name: string;
	description: string | null;
	widget_token: string;
	allowed_domains: string[] | null;
	is_active: boolean;
	/** Platform-admin block; when true the widget is blocked regardless of
	 *  is_active (worker stops serving it). Set only from the admin panel. */
	admin_blocked: boolean;
	/** Wizard Appearance config (chatbot_scripts.appearance) — the single home
	 *  of widget rendering config; the legacy columns above are fallbacks. */
	appearance: unknown;
	/** chatbot_scripts.white_label — powered-by footer config
	 *  ({ enabled, brandName, logoUrl, disclaimer }); honoured only while the
	 *  org holds the whitelabel entitlement (checked at serve time). */
	white_label: unknown;
	teams?: {
		id: string;
		name: string;
		status: string;
		is_active: boolean;
		/** teams.channels_enabled — tenant kill switch for every customer channel.
		 *  getChatbotScriptByToken filters on it, so a record that reaches here
		 *  always has it true; kept on the type for logging and cache inspection. */
		channels_enabled: boolean;
		/** teams.ai_agent_type — 'TEXT' | 'VOICE' | 'TEXTANDVOICE'. The AI Agent
		 *  step's Agent Type card; gates the widget's header call button. */
		ai_agent_type: string | null;
		/** teams.agent_runtime_config — carries the AI persona name (botName). */
		agent_runtime_config: unknown;
		/** Org fields needed for the serve-time whitelabel entitlement check. */
		organizations?: {
			id: string;
			org_plan_id: string | null;
			stripe_whitelabel_subscription_id: string | null;
		} | null;
	} | null;
};
