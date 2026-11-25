import { v7 as uuidv7 } from 'uuid';
export type MessageKeyPrefix = 'message:attachment' | 'message:message';

export const DO_STORAGE_KEYS = {
	lastTypingAt: 'meta:lastTypingAt',
	teamId: 'meta:teamId',
	convId: 'meta:convId',
	conversationMemory: 'meta:conversationMemory',
	conversationMemoryDirty: 'meta:conversationMemoryDirty',
	escalationPending: 'escalation:pending',
	/** The in-progress chat booking (utils/booking-flow): the times offered and
	 *  not yet chosen, or the hold awaiting the customer's details. Cleared on
	 *  confirmation, decline, or when the hold lapses. */
	bookingFlow: 'booking:flow',
	/** The in-progress External API request (utils/external-api-request.ts
	 *  ExternalApiFlowState): inputs being collected, details awaiting the
	 *  customer's "yes", or an action in flight. Cleared when it completes, is
	 *  declined, or the customer moves on. */
	externalApiFlow: 'externalApi:flow',
	/** Recent External API calls in this conversation ({at, kind}[]) — the
	 *  per-conversation rate limit. */
	externalApiCalls: 'externalApi:calls',
	nextEscalationCheck: 'alarm:nextEscalationCheck',
	channelMeta: 'meta:channelMeta',
	/** The last provider message ids taken from this conversation's channel, so a
	 *  redelivered webhook is dropped instead of posted twice. */
	recentExternalMessageIds: 'meta:recentExternalMessageIds',
	/** Set once `conversation.created` has been sent to the team's customer
	 *  webhooks for a WEB WIDGET conversation (channel conversations announce
	 *  themselves from utils/channel-ingest.ts). */
	webhookConversationCreatedSent: 'webhook:conversationCreatedSent',
	/** Epoch ms of the newest customer message on a comment thread — an agent's auto-resolve must not bury a comment that arrived after the reply. */
	lastCommentInboundAt: 'meta:lastCommentInboundAt',
	/** Set once the idle CSAT check has run for this conversation — the judge is
	 *  an LLM call, so it must not re-run on every subsequent alarm. */
	csatIdleChecked: 'csat:idleChecked',
	/** Set once the "conversation ended" questionnaire has been decided for this
	 *  AI-only chat — sent, skipped, or the dashboard was unreachable. Never
	 *  retried: a late retry would land AFTER the CSAT question, and the
	 *  customer's next reply has to stay readable as the rating. */
	questionnaireEndingChecked: 'questionnaire:endingChecked',
	/** Set once the after-chat follow-up nudge stage is finished for the current
	 *  silence — the nudge was sent, or the conversation was found ineligible.
	 *  Cleared whenever the customer is active again, so a later silence in the
	 *  same conversation gets its own nudge. */
	followUpChecked: 'followUp:checked',
	/** When the follow-up nudge was sent (epoch ms). The end-session step is
	 *  timed from HERE, not from the customer's last activity, so the owner's
	 *  "then end the chat after N seconds" means what it says. */
	followUpNudgeSentAt: 'followUp:nudgeSentAt',
	/** The conversation that succeeded this one after it was resolved. Written
	 *  the first time a customer writes into the closed conversation, and reused
	 *  for every later message, so a client that never picked up the new id
	 *  cannot spawn a conversation per message. */
	replacementConvId: 'meta:replacementConvId',
	/** A complaint the AI has asked the customer to describe, because nobody was
	 *  available to take it (see ChatRoom.handleBehaviourEscalation). The next
	 *  customer message is taken as the description and files the ticket. */
	complaintAwaitingDetails: 'complaint:awaitingDetails',
	/** A request for a person that gave no reason, asked about because nobody was
	 *  available to take it (see ChatRoom.maybeAskAgentRequestReason). The next
	 *  customer message is taken as the reason and rides the handoff into the ticket. */
	agentRequestAwaitingReason: 'agentRequest:awaitingReason',
} as const;

/** The AI asked why the customer wants a person; the next message answers it. */
export type AgentRequestAwaitingReason = {
	askedAt: number;
};

/** What the complaint looked like when the AI asked for its details. */
export type ComplaintAwaitingDetails = {
	reason: string;
	topics: string[];
	askedAt: number;
};

export type DoEscalationState = {
	teamId: string;
	summary: string;
	reason: string;
	confidence: number;
	escalatedAt: number;
};

export const buildAttachmentKey = ({ messageId, attachmentId }: { messageId: string; attachmentId: string }) => {
	return `message:${messageId}:attachment:${attachmentId}`;
};

export const buildMessageKey = ({ messageId }: { messageId: string }) => {
	return `message:${messageId}`;
};

export const isMessageStorageKey = (key: string): boolean => /^message:[^:]+$/.test(key);

export const isAttachmentStorageKey = (key: string): boolean => /^message:[^:]+:attachment:[^:]+$/.test(key);

export const getUuidV7 = () => uuidv7();
