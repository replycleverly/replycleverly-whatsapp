/**
 * The last few messages, shaped for the intent classifier.
 *
 * The classifier used to see only the running summary and the current message.
 * A short reply is unreadable that way: "thats it." right after "Is there
 * anything else I can help you with?" is a goodbye, but with the question hidden
 * the model read it as the customer restating their request for a person
 * (QA, 2026-09-28: explicit_agent_request on it). Showing what the message is
 * REPLYING TO is what disambiguates it — the summary alone cannot, because it is
 * a digest of the past, not the line the customer is answering.
 *
 * Dependency-free so it can be unit-tested with
 * `node --experimental-strip-types utils/intent-context.test.ts`.
 */

/** How many earlier messages to show. Enough to see the question being answered. */
export const INTENT_CONTEXT_LIMIT = 3;

/** Per-message cap, so one long answer cannot swamp the prompt. */
export const INTENT_CONTEXT_MAX_CHARS = 300;

export type IntentContextMessage = {
	/** 'notice' is the worker's own system message (e.g. "…I've created ticket X…"). */
	role: 'customer' | 'assistant' | 'agent' | 'notice';
	content: string;
};

const ROLE_BY_SENDER: Record<string, IntentContextMessage['role']> = {
	user: 'customer',
	bot: 'assistant',
	agent: 'agent',
	system: 'notice',
};

/**
 * The messages that came right before the customer's current one, oldest first.
 *
 * The store already holds the current message by the time the classifier runs,
 * so its last customer occurrence is dropped (only the last — an identical
 * earlier message is real context). Blank rows are skipped and long ones cut.
 */
export function buildIntentContext(
	messages: { content: string; sender_type: string }[],
	currentMessage: string,
	options: { limit?: number; maxChars?: number } = {},
): IntentContextMessage[] {
	const limit = options.limit ?? INTENT_CONTEXT_LIMIT;
	const maxChars = options.maxChars ?? INTENT_CONTEXT_MAX_CHARS;
	const current = currentMessage.trim();

	const rows = [...messages];
	for (let i = rows.length - 1; i >= 0; i--) {
		if (rows[i].sender_type === 'user' && typeof rows[i].content === 'string' && rows[i].content.trim() === current) {
			rows.splice(i, 1);
			break;
		}
	}

	const context: IntentContextMessage[] = [];
	for (const row of rows) {
		const role = ROLE_BY_SENDER[row.sender_type];
		const content = typeof row.content === 'string' ? row.content.trim() : '';
		if (!role || !content) continue;
		context.push({ role, content: content.length > maxChars ? `${content.slice(0, maxChars)}…` : content });
	}
	return context.slice(-limit);
}

const ROLE_LABEL: Record<IntentContextMessage['role'], string> = {
	customer: 'Customer',
	assistant: 'Assistant',
	agent: 'Agent',
	notice: 'Notice',
};

/** The transcript lines for the prompt, one per message. Empty input → ''. */
export function formatIntentContext(context: IntentContextMessage[]): string {
	return context.map((message) => `${ROLE_LABEL[message.role]}: ${message.content.replace(/\s*\n\s*/g, ' ')}`).join('\n');
}
