/** Minimum interval between typing-indicator broadcasts per connection. */
export const TYPING_RATE_LIMIT_MS = 1000;

/** Max visitor messages allowed within MESSAGE_RATE_LIMIT_WINDOW_MS. */
export const MESSAGE_RATE_LIMIT_MAX = 10;

/** Sliding window for visitor message rate limiting. */
export const MESSAGE_RATE_LIMIT_WINDOW_MS = 10_000;

/** Retry-After hint (seconds) returned when the message rate limit is exceeded. */
export const MESSAGE_RATE_LIMIT_RETRY_AFTER_SECONDS = 10;

/** Max concurrent visitor WebSocket connections per conversation. */
export const MAX_VISITOR_CONNECTIONS = 3;

/**
 * Close idle conversations after this period without typing activity: the DO
 * flushes and drops its sockets, and an AI-only conversation is resolved
 * (ChatRoom.handleIdleTimeout). One a human touched is left open for them.
 */
export const IDLE_TIMEOUT_MS = 15 * 60 * 1000;

/**
 * Silence after which an AI-only conversation is considered over and the
 * post-chat CSAT request is considered (ChatRoom.maybeSendIdleCsatPrompt).
 *
 * Deliberately far shorter than IDLE_TIMEOUT_MS: the request has to land while
 * the widget is plausibly still open, and by the 15-minute close the customer
 * is long gone. Overridable per environment with CSAT_IDLE_PROMPT_SECONDS.
 */
export const CSAT_IDLE_PROMPT_MS = 3 * 60 * 1000;

/** Interval between escalation re-checks while escalation state is active. */
export const ESCALATION_CHECK_INTERVAL_MS = 15 * 60 * 1000;

/**
 * Default window an escalated conversation waits in the queue for an agent to
 * claim it before it falls back to a support ticket. This is a human reaction
 * window — notice the alert, finish the current chat, click Claim — not an
 * auto-assignment retry budget, which is why it is minutes rather than seconds.
 * Overridable per team via agent_runtime_config.agent_assignment_timeout_minutes.
 */
export const DEFAULT_AGENT_ASSIGNMENT_TIMEOUT_MINUTES = 10;

/** Default interval between queue watchdog passes during the wait window. */
export const DEFAULT_AGENT_ASSIGNMENT_CHECK_INTERVAL_SECONDS = 60;

export const MESSAGE_SENDER_TYPE = {
	USER: 'user',
	BOT: 'bot',
	AGENT: 'agent',
	SYSTEM: 'system',
} as const;

export type MessageSenderType = (typeof MESSAGE_SENDER_TYPE)[keyof typeof MESSAGE_SENDER_TYPE];

/** WebSocket session roles — all sender types except system. */
export type ConnectionRole = Exclude<MessageSenderType, typeof MESSAGE_SENDER_TYPE.SYSTEM>;

const MESSAGE_SENDER_TYPE_VALUES = new Set<string>(Object.values(MESSAGE_SENDER_TYPE));

export function isMessageSenderType(value: string): value is MessageSenderType {
	return MESSAGE_SENDER_TYPE_VALUES.has(value);
}

export function isConnectionRole(value: string): value is ConnectionRole {
	return isMessageSenderType(value) && value !== MESSAGE_SENDER_TYPE.SYSTEM;
}

/**
 * Presence reflects live websocket connectivity and heartbeat freshness.
 * It is computed automatically by the Durable Object and is never user-controlled.
 */
export const PRESENCE_STATUS = {
	ONLINE: 'ONLINE',
	OFFLINE: 'OFFLINE',
} as const;

export type PresenceStatus = (typeof PRESENCE_STATUS)[keyof typeof PRESENCE_STATUS];

const PRESENCE_STATUS_VALUES = new Set<string>(Object.values(PRESENCE_STATUS));

export function isPresenceStatus(value: string): value is PresenceStatus {
	return PRESENCE_STATUS_VALUES.has(value);
}

/**
 * Availability reflects the agent's explicit preference to receive or reject new work.
 * It is stored in PostgreSQL and changed only from UI actions.
 */
export const AGENT_AVAILABILITY_STATUS = {
	AVAILABLE: 'AVAILABLE',
	BUSY: 'BUSY',
	AWAY: 'AWAY',
	/** Left the workspace (the dashboard may still be open). Non-routable, like AWAY. */
	OFFLINE: 'OFFLINE',
} as const;

export type AgentAvailabilityStatus = (typeof AGENT_AVAILABILITY_STATUS)[keyof typeof AGENT_AVAILABILITY_STATUS];

const AGENT_AVAILABILITY_STATUS_VALUES = new Set<string>(Object.values(AGENT_AVAILABILITY_STATUS));

export function isAgentAvailabilityStatus(value: string): value is AgentAvailabilityStatus {
	return AGENT_AVAILABILITY_STATUS_VALUES.has(value);
}

/** Default max concurrent conversations per agent when not specified in user_profile. */
export const DEFAULT_AGENT_MAX_CAPACITY = 5;

/** Fallback display label when user_profile.display_name is null or empty. */
export const DEFAULT_AGENT_DISPLAY_NAME = 'Agent';

export const TOKEN_KIND = {
	SESSION: 'session',
	CONTACT_FORM: 'contact_form',
} as const;

export type TokenKind = (typeof TOKEN_KIND)[keyof typeof TOKEN_KIND];

const TOKEN_KIND_VALUES = new Set<string>(Object.values(TOKEN_KIND));

export function isTokenKind(value: string): value is TokenKind {
	return TOKEN_KIND_VALUES.has(value);
}

export const PlanLimitCodes = {
	AI_CREDITS_PER_MONTH: 'ai_credits_per_month',
} as const;

export const PLAN_PERMISSION_CODES = {
	AI_IMAGE_RESPONSES_ENABLED: 'ai_image_responses_enabled',
} as const;
