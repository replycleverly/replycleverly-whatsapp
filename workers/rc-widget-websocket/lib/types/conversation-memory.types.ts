/** Maximum words retained in rolling conversation memory summaries. */
export const CONVERSATION_SUMMARY_MAX_WORDS = 300;

export type ConversationMemory = {
	summary: string;
	lastUpdatedAt: number;
	messageCount: number;
	/** ISO timestamp set on first message ingestion; never updated afterward. */
	createdAt?: string;
};

/** Set createdAt on first ingestion; leave unchanged on subsequent updates. */
export function withFirstIngestionTimestamp(memory: ConversationMemory): ConversationMemory {
	if (memory.createdAt) {
		return memory;
	}
	return { ...memory, createdAt: new Date().toISOString() };
}

export type ConversationSummaryUpdateInput = {
	oldSummary: string;
	customerMessage: string;
	botReply?: string | null;
};
