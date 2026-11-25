import { z } from 'zod';
import { MESSAGE_SENDER_TYPE } from '../constants/chat-room.constants';
/** Agent returned by PostgreSQL eligibility — availability and membership already applied. */
export type EligibleAgent = {
	agentId: string;
};

export type EligibleAgentRow = {
	agent_id: string;
};

export type AgentPresenceAuthResult = { authorized: true } | { authorized: false; status: number; message: string };

export type AgentPresenceAttachment = {
	agentId: string;
	teamId: string;
	lastSeenAt: number;
};

export type ReleaseBody = {
	conversation_id: string;
	/** Optional — inferred from assignment history when omitted. */
	agent_id?: string;
};

export const messageBodySchema = z.object({
	// Omitted/empty → broadcast to every connected agent of the team.
	candidateAgentIds: z.array(z.string()).optional(),
	conversationId: z.string(),
	messageId: z.string(),
	sender: z.enum([MESSAGE_SENDER_TYPE.USER, MESSAGE_SENDER_TYPE.BOT, MESSAGE_SENDER_TYPE.AGENT, MESSAGE_SENDER_TYPE.SYSTEM]),
	// 'comment' | 'story' for a public-surface conversation. Lets the inbox recognise a
	// brand-new comment thread (one it has no row for yet) and refresh its list.
	surface: z.enum(['comment', 'story']).optional(),
});

export type SendMessageBody = z.infer<typeof messageBodySchema>;
