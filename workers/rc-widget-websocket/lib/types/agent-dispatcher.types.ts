import type { EscalationAssignmentMetadata } from './supabase.types';
import type { AssignmentEvent } from './assignment-event.types';

export type EnqueuePayload = {
	conversationId: string;
	teamId: string;
	groupId?: string;
	escalationMetadata?: EscalationAssignmentMetadata;
	escalatedAt: number;
	expiresAt: number;
};

export type PendingNotification = {
	conversationId: string;
	teamId: string;
	event: AssignmentEvent;
	attempts: number;
};

export type CreateSupportTicketInput = {
	conversationId: string;
	teamId: string;
	guestEmail: string | null;
	summary: string;
	reason?: string;
};

export type CreateSupportTicketResult = { ok: true; ticketId: string } | { ok: false; error: string };

export type SendAgentWaitTimeoutEmailInput = {
	to: string;
	conversationId: string;
	teamName?: string;
	ticketId?: string;
};
