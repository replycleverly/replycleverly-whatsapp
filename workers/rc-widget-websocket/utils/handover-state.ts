/**
 * The custody state machine for AI → human handover, as pure functions over a
 * conversation row. Every decision about who owns the next reply is derived
 * here so the ChatRoom, the escalation writer and the tests cannot drift apart.
 *
 * Source of truth is two columns on `conversations`:
 *   - assigned_agent_id : the human custodian, or NULL
 *   - assignment_status : 'none' | 'queued' | 'assigned' | 'timeout'
 *
 * Custody, in order of precedence:
 *   agent   — a human owns the conversation (assigned_agent_id set)
 *   waiting — handover requested, nobody has claimed it yet ('queued')
 *   ai      — the bot owns the next reply ('none', or 'timeout')
 *
 * WHY 'timeout' IS AI CUSTODY AND NOT 'waiting'
 * 'timeout' means the wait window expired with nobody claiming, so the
 * dispatcher raised a support ticket and told the customer the team will follow
 * up by email (AgentDispatcher.handleWaitExpired → ChatRoom 'timeout' event).
 * At that moment no human is coming to this conversation any more — the work
 * moved to the ticket. Treating it as human custody left the bot permanently
 * gagged: every later customer message, in this session or after a reload, got
 * NOTHING back, and nothing in the product could ever move the row out of
 * 'timeout' except an agent finding it in the Unassigned tab and flipping the
 * AI Responding toggle by hand.
 *
 * So 'timeout' returns the next reply to the AI. The column keeps its meaning
 * everywhere else — the dashboard still files a timed-out conversation under
 * Unassigned (lib/conversations/queries.ts) and the status-event row still
 * records the unclaimed wait — this only decides who answers next. A customer
 * who asks for a human AGAIN after a timeout re-enters the queue normally
 * (see decideHandoverTransition), and the ticket is deduped rather than
 * duplicated (findOpenTicketForConversation).
 */

/** `conversations.assignment_status` values. */
export const HANDOVER_STATUS = {
	NONE: 'none',
	QUEUED: 'queued',
	ASSIGNED: 'assigned',
	TIMEOUT: 'timeout',
} as const;

export type HandoverStatus = (typeof HANDOVER_STATUS)[keyof typeof HANDOVER_STATUS];

/** The two columns custody is derived from. */
export type ConversationCustodyRow = {
	assigned_agent_id?: string | null;
	assignment_status?: string | null;
};

export type Custody = 'ai' | 'waiting' | 'agent';

/**
 * Who owns the next reply. `assigned_agent_id` wins over `assignment_status`:
 * a row that still says 'queued' while an agent id is set has been claimed,
 * and the agent — never the bot — answers next.
 *
 * Only 'queued' is a wait for a person. 'timeout' is a wait that already ended
 * in a ticket, which is AI custody again — see the module header.
 */
export function conversationCustody(row: ConversationCustodyRow | null | undefined): Custody {
	if (!row) return 'ai';
	if (row.assigned_agent_id) return 'agent';
	if (row.assignment_status === HANDOVER_STATUS.QUEUED) {
		return 'waiting';
	}
	return 'ai';
}

/**
 * True when a human owns the next reply and the bot must stay silent —
 * the conversation is waiting for a claim, or already claimed.
 */
export function isHumanCustody(row: ConversationCustodyRow | null | undefined): boolean {
	return conversationCustody(row) !== 'ai';
}

export type HandoverTransition =
	/** The AI still holds it: claim the handover and run the queueing flow. */
	| { action: 'request' }
	/** Somebody already asked for a human (or has one): do nothing again. */
	| { action: 'skip'; reason: 'already_waiting' | 'already_assigned' };

/**
 * Decide whether an escalation should start a NEW handover.
 *
 * This is the idempotency gate: a visitor who asks for a human three times in
 * a row, or a trigger word that fires while the LLM turn for the previous
 * message is still in flight, must produce ONE waiting entry, ONE
 * "connecting you" message and ONE queue alert — not three of each.
 *
 * A conversation that already timed out is NOT one of those repeats: that wait
 * is over and its ticket is filed, so a customer who asks for a person again
 * gets a fresh queue entry rather than silence. Only 'queued' is a live wait.
 */
export function decideHandoverTransition(row: ConversationCustodyRow | null | undefined): HandoverTransition {
	const custody = conversationCustody(row);
	if (custody === 'agent') return { action: 'skip', reason: 'already_assigned' };
	if (custody === 'waiting') return { action: 'skip', reason: 'already_waiting' };
	return { action: 'request' };
}
