import type { EscalationAssignmentMetadata } from './supabase.types';
import type { AssignmentEvent } from './assignment-event.types';

export type EnqueuePayload = {
	conversationId: string;
	teamId: string;
	groupId?: string;
	escalationMetadata?: EscalationAssignmentMetadata;
	escalatedAt: number;
	expiresAt: number;
	/**
	 * When the team's agents were last alerted that this conversation is waiting
	 * (epoch ms). Set on enqueue and refreshed each time the watchdog re-alerts,
	 * so processQueue can nudge still-waiting entries without ringing every pass.
	 */
	lastAlertedAt?: number;
};

export type PendingNotification = {
	conversationId: string;
	teamId: string;
	event: AssignmentEvent;
	attempts: number;
};

export type SendAgentWaitTimeoutEmailInput = {
	to: string;
	conversationId: string;
	teamId: string;
	teamName?: string;
	/** The ticket row's id, for the email delivery log. */
	ticketId?: string;
	/** What the customer is told to quote (the ticket reference, else its id). */
	ticketReference?: string;
};

export type CreateSupportTicketInput = {
	conversationId: string;
	teamId: string;
	guestEmail: string | null;
	summary: string;
	reason?: string;
	/** tickets.source label. Defaults to 'escalation_timeout' (the wait-timeout
	 *  path); the 'collect' fallback mode passes 'ai_fallback_collect' and the
	 *  post-answer no-answer gate 'ai_fallback_no_answer'. */
	source?: string;
	/** Configured trigger words that caused the escalation, when it was the
	 *  deterministic keyword path. Stored on tickets.metadata.triggerWords, which
	 *  the dashboard reads back as the ticket's "AI Trigger" chip. */
	triggerWords?: string[];
};

export type CreateSupportTicketResult =
	| {
			ok: true;
			ticketId: string;
			ticketNumber: string;
			/** True when the dashboard emailed the customer the owner's "Ticket
			 *  Created" template — callers must then skip their own notice. */
			customerEmailed: boolean;
			/** True when an open ticket for this conversation already existed and
			 *  was reused: nothing was inserted, no alert row, no email. */
			deduped?: boolean;
	  }
	| {
			ok: false;
			error: string;
			/** True when ticket creation is switched off for this business
			 *  (teams.is_tickets_enabled) or the platform (app_config
			 *  tickets.enabled). Not a failure: nothing was attempted, so
			 *  callers skip quietly and keep the conversation with a human
			 *  rather than logging an error or promising a ticket. */
			disabled?: true;
	  };
