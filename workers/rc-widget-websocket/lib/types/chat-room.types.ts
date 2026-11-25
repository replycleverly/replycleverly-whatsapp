import type { ConnectionRole, MessageSenderType } from '../constants/chat-room.constants';
import type { ChannelMeta } from './channel.types';

export type TeamWithPlanLimitDbResponse = {
	team_id: string;
	name: string;
	ai_agent_type: string | null;
	description: string | null;
	/** teams.business_industry is jsonb ({key, displayName, customLabel?}); key joins system_domains in the team_with_plan_limits view. customLabel holds the free-text industry when key === 'other' (the "Others" option). */
	business_industry: { key: string; displayName: string; customLabel?: string } | null;
	extraction_prompt_override: string | null;
	question_enrich_prompt: string | null;
	fallback_response: string | null;
	locale: string | null;
	agent_max_capacity: number | null;
	org_id: string;
	org_plan_id: string;
	permission_code: string;
	plan_limit: string; // comes back as text from SQL, you can parse to number
	data_type: string; // e.g. "number"
	ticket_prefix: string | null;
	key: string | null;
	display_name: string | null;
	domain_description: string | null;
	default_system_instruction: string | null;
	default_answer_prompt: string | null;
	default_intent_filter_prompt: string | null;
};

export type PermissionCode =
	| 'max_users'
	| 'branding_enabled'
	| 'knowledge_chunk_label_limit'
	| 'ai_credits_per_month'
	| 'max_vendor_clients'
	| 'ai_max_input_token_count'
	| 'ai_max_output_token_count'
	| 'sso_enabled'
	| 'ai_image_responses_enabled';

type TeamPermission = {
	plan_limit: string;
	data_type: 'number' | 'boolean' | 'string';
};

type Industry = {
	key: string;
	display_name: string | null;
	domain_description: string | null;
	default_system_instruction: string | null;
	default_answer_prompt: string | null;
	default_intent_filter_prompt: string | null;
};

type TeamWithPlanLimit = {
	team_id: string;
	name: string;
	ai_agent_type: string | null;
	description: string | null;
	/** teams.business_industry is jsonb ({key, displayName, customLabel?}); key joins system_domains in the team_with_plan_limits view. customLabel holds the free-text industry when key === 'other' (the "Others" option). */
	business_industry: { key: string; displayName: string; customLabel?: string } | null;
	custom_instructions: string | null;
	/** teams.agent_runtime_config — topP/topK/maxOutputTokens, channels, voice, aiAssist guardrails, cache, agent-assignment tuning. Fetched separately from the teams table — the team_with_plan_limits view does not expose it. */
	agent_runtime_config: Record<string, unknown> | null;
	/** Resolved AI persona name ("Agent Display Name") from the active chatbot_scripts.appearance.agentDisplayName — the widget embed config. Null when unset (falls back to the team name in the prompt identity). */
	agent_display_name: string | null;
	/** teams.agent_behaviour_config — the wizard's Creativity + Tone of Voice + When-No-Information cards: ai_temp, tone_of_voice {mode, prompt, additional_note}, behaviour_on_no_information. Fetched separately alongside agent_runtime_config. */
	agent_behaviour_config: Record<string, unknown> | null;
	/** teams.data_collection_config — the wizard's Customer Data Collection step (enable toggle, instructions, standard + custom fields). Fetched separately from the teams table alongside agent_runtime_config. */
	data_collection_config: Record<string, unknown> | null;
	/** teams.is_booking_enabled AND the plan includes booking (smart_booking_enabled) — resolved in team-metadata-do. The business's own switch on appointment booking. Read fresh with the other teams columns on every turn, so switching it off in the dashboard stops the AI offering times on the customer's next message. Only a prefilter: the dashboard's booking endpoints re-check it (and the platform switch) on every call. */
	is_booking_enabled: boolean;
	extraction_prompt_override: string | null;
	question_enrich_prompt: string | null;
	fallback_response: string | null;
	locale: string | null;
	agent_max_capacity: number | null;
	org_id: string;
	org_plan_id: string;
	ticket_prefix: string | null;
	permissions: Partial<Record<PermissionCode, TeamPermission>>;
	industry: Industry | null;
};

type RawTeamWithPlanLimit = Omit<TeamWithPlanLimit, 'permissions'> & {
	permission_code: PermissionCode;
	plan_limit: string;
	data_type: TeamPermission['data_type'];
};

export type GroupedTeamWithPlanLimit = Omit<RawTeamWithPlanLimit, 'permission_code' | 'plan_limit' | 'data_type'> & {
	permissions: Partial<Record<PermissionCode, TeamPermission>>;
};

/** Per-connection state persisted on the WebSocket across hibernation. */
export type SessionAttachment = {
	visitorId: string;
	role: ConnectionRole;
	convId: string;
	agentId?: string;
	agentName?: string;
	lastTypingAt?: number;
	lastSeenAt: number;
	teamId?: string;
};

export type MessageNotifyPayload = {
	type: 'message';
	message_id: string;
	conversationId: string;
};

export type TypingNotifyPayload = {
	type: 'typing';
	conversationId: string;
	is_typing: boolean;
	sender_type: MessageSenderType;
	visitor_id?: string;
	agent_id?: string;
	agent_name?: string;
};

/**
 * Sent to VISITOR sockets the moment a conversation is closed under them —
 * the idle timeout on a chat the AI handled alone (ChatRoom.handleIdleTimeout),
 * or a support ticket taking over the follow-up (handleNoAgentsAvailable). The
 * widget's cue to reset itself: the conversation it is holding is finished and
 * will not accept it back, so re-bootstrapping hands it a fresh one.
 *
 * Purely advisory — a widget that ignores the frame is not broken. It keeps
 * showing a stale transcript, and the first message typed into the closed
 * conversation is rerouted into a successor server-side anyway
 * (rerouteMessageIfConversationClosed).
 */
export type ConversationResolvedPayload = {
	type: 'conversation_resolved';
	conversationId: string;
	/** Why it closed, so the widget can tell this apart from future closers.
	 *  'idle_timeout'   — the AI-only idle alarm closed an abandoned chat.
	 *  'ticket_created' — nobody was available and a support ticket took over. */
	reason: 'idle_timeout' | 'ticket_created';
};

export type PresenceNotifyPayload = {
	type: 'presence';
	conversationId: string;
	status: 'online' | 'offline';
	sender_type: MessageSenderType;
	visitor_id?: string;
	agent_id?: string;
};

export type AgentAssignedNotifyPayload = {
	type: 'agent_assigned';
	conversationId: string;
	agent_id: string;
	agent_name: string;
};

export type ParsedRestMessage = {
	content: string;
	file: File | null;
	agentId?: string;
	/** Outbound channel address, present on trusted webhook-ingested messages. */
	channelMeta?: ChannelMeta;
	/** Provider id of this inbound message; a repeat is dropped (see ChatRoom). */
	externalMessageId?: string;
	/**
	 * Sender override for trusted (RC API key) requests: 'bot' lets the
	 * dashboard backend post bot messages (e.g. the CSAT prompt on resolve);
	 * 'agent' is accepted only together with `fromChannel`.
	 * Ignored for regular visitor/agent requests.
	 */
	sender?: string;
	/**
	 * Trusted requests only: the message was typed by the business in the
	 * provider's own app (e.g. Telegram on the owner's phone) and arrived back
	 * through the channel webhook. Saved as an agent message with
	 * is_from_native_app, never delivered to the channel again (it is already
	 * there) and never answered by the AI.
	 */
	fromChannel?: boolean;
	/** With fromChannel: this message switched the conversation's AI off (recorded in messages.metadata.aiPaused). */
	aiPaused?: boolean;
};

export type RateLimitResult = { allowed: true } | { allowed: false; retryAfter: number };

export type ConnectionLimitResult = { allowed: true } | { allowed: false };

export type FetchMessagesArgs = {
	convId: string;
	teamId: string;
	limit: number;
	startAfter: string | null; // ISO timestamp or message ID
};

export type DeviceType = 'desktop' | 'mobile' | 'tablet' | 'unknown';

export type ConversationMetadataInput = {
	ip_address?: string;
	user_agent?: string;
	browser?: string;
	os?: string;
	device_type?: DeviceType;
	country?: string;
	city?: string;
	timezone?: string;
	referrer_url?: string;
	utm_source?: string;
	utm_medium?: string;
	utm_campaign?: string;
	custom?: Record<string, unknown>;
};
