/**
 * Conversation lifecycle: which statuses are still live, which are final, and
 * what to do with a customer message that arrives for each.
 *
 *   open     → live. Messages append, the AI answers, agents can claim it.
 *   snoozed  → live but parked. Legacy only — nothing writes it any more — and
 *              a customer message wakes it back up.
 *   resolved → TERMINAL. The team (or the idle alarm) closed the chat and
 *              counted it. It never becomes open again, its message history
 *              never grows, and its metadata never changes. A customer who
 *              types into it gets a NEW conversation instead.
 *
 * The one thing a resolved conversation still accepts is the answer to the CSAT
 * request it sent on its way out — that reply belongs to the conversation being
 * rated, not to a new one, and only while the request is still pending
 * (isCsatPending, bounded by CSAT_REPLY_WINDOW_MS). Once that window closes,
 * even a bare "4" starts a new conversation.
 *
 * Dependency-free apart from the CSAT contract so it can be unit-tested with
 * `node utils/conversation-lifecycle.test.ts`.
 */

import { isCsatPending, parseCsatRating, type CsatState } from './csat-rating.ts';

export const CONVERSATION_STATUS = {
	OPEN: 'open',
	SNOOZED: 'snoozed',
	RESOLVED: 'resolved',
} as const;

/** Statuses a conversation can never leave. */
export const TERMINAL_CONVERSATION_STATUSES: readonly string[] = [CONVERSATION_STATUS.RESOLVED];

/** True when the conversation is closed for good and must not be mutated. */
export function isTerminalConversationStatus(status: string | null | undefined): boolean {
	return typeof status === 'string' && TERMINAL_CONVERSATION_STATUSES.includes(status);
}

/**
 * What to do with one inbound customer message.
 *
 *   'accept'           → the normal path: store it, route it, let the AI answer.
 *   'csat_capture'     → a rating for the still-pending request on a closed
 *                        conversation; capture it there and thank the customer.
 *   'new_conversation' → the conversation is closed for good; the message
 *                        belongs to a fresh one.
 */
export type CustomerMessageRouting = 'accept' | 'csat_capture' | 'new_conversation';

/**
 * Decide where an inbound customer message belongs. The single place that
 * answers "may this message touch this conversation?" — the ChatRoom calls it
 * before anything is written, so a resolved conversation is never mutated and
 * an expired CSAT request can never intercept a message.
 *
 * @param conversation - The conversation's status + CSAT columns.
 * @param message - The customer's message text.
 * @param now - Clock override, for tests and fixed reference points.
 */
export function classifyCustomerMessage(
	conversation: CsatState & { status?: string | null },
	message: string,
	now: number = Date.now(),
): CustomerMessageRouting {
	if (!isTerminalConversationStatus(conversation.status)) {
		return 'accept';
	}
	// Closed, but the rating it asked for is still outstanding: a reply that IS
	// a score closes that loop. Anything else — including a message that merely
	// contains a digit — is a new question and gets a new conversation.
	if (isCsatPending(conversation, now) && parseCsatRating(message) !== null) {
		return 'csat_capture';
	}
	return 'new_conversation';
}
