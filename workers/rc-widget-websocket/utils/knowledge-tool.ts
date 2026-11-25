/**
 * Knowledge lookup as a native Gemini function call.
 *
 * Retrieval normally runs ONCE, before the answer model sees anything, on the
 * customer's wording. When their word is not the document's word ("branches"
 * vs "Address: 226 Rue de Rivoli"), the keyword search finds nothing, the
 * vector search ranks the right chunk low, and the model is told it has no
 * information — although it would have recognised the match instantly.
 *
 * With KNOWLEDGE_TOOL=tools the model gets ONE function, `search_knowledge`,
 * and may search again with its own wording (synonyms, the other language)
 * before it concedes. The first retrieval and its prompt are unchanged; the
 * tool only adds a second chance.
 *
 * This module is only the translation, both ways:
 *
 *   buildKnowledgeTool ───▶ functionDeclaration
 *   functionCall ─────────▶ knowledgeQueries (cleaned, de-duplicated, capped)
 *   chunks ───────────────▶ knowledgeResponse  (what the model reads back)
 *
 * It runs no search itself (the caller injects it), so it stays dependency-free
 * (types only) and runs under
 * `node --experimental-strip-types utils/knowledge-tool.test.ts`.
 */

import type { FunctionCallLike, FunctionDeclaration } from './external-api-tools.ts';

export const KNOWLEDGE_TOOL_NAME = 'search_knowledge';

export type KnowledgeToolMode = 'off' | 'tools';

/** Searches one answer may run, summed over every round. Each costs an embedding + a query. */
export const MAX_KNOWLEDGE_SEARCHES = 2;

/** Longest search text kept; a model that pastes the whole conversation here is wasting the call. */
const MAX_QUERY_CHARS = 200;

/** Most passages handed back per search — the first retrieval already carries 8. */
export const MAX_TOOL_PASSAGES = 5;

/**
 * `KNOWLEDGE_TOOL`: unset or anything other than `tools` leaves the answer
 * exactly as it is today, so a typo can never switch the path on by accident.
 */
export function knowledgeToolMode(env: unknown): KnowledgeToolMode {
	const raw = (env as { KNOWLEDGE_TOOL?: unknown } | null | undefined)?.KNOWLEDGE_TOOL;
	return typeof raw === 'string' && raw.trim().toLowerCase() === 'tools' ? 'tools' : 'off';
}

/**
 * Whether the model must search before it may reply. The tool is optional
 * otherwise, and a model holding "say you do not have it" rules skips it (QA,
 * 2026-10-20: "branches" never became "locations"). Forced only when the first
 * retrieval did not clearly answer AND something was asked — a greeting or a
 * hand-over of contact details has nothing to search for.
 */
export function mustSearchFirst(sufficiency: 'sufficient' | 'partial' | 'insufficient', hasQuestion: boolean): boolean {
	return hasQuestion && sufficiency !== 'sufficient';
}

export function buildKnowledgeTool(): FunctionDeclaration {
	return {
		name: KNOWLEDGE_TOOL_NAME,
		description:
			"Search this business's knowledge base again with different words. Use it when the knowledge already given does not clearly answer the customer's question. Returns the passages that match, or none.",
		parameters: {
			type: 'OBJECT',
			properties: {
				query: {
					type: 'STRING',
					description:
						'What to look for, in a few words: the customer\'s topic reworded (a synonym, or the term a business would print, e.g. "branches" → "locations address") and in the language the knowledge is likely written in.',
				},
			},
		},
	};
}

/** The calls to this tool among a response's function calls. */
export function knowledgeCalls(calls: readonly FunctionCallLike[] | undefined): FunctionCallLike[] {
	return (calls ?? []).filter((call) => call.name === KNOWLEDGE_TOOL_NAME);
}

/** One call's search text, cleaned; null when there is nothing usable to search. */
export function queryOfCall(call: FunctionCallLike): string | null {
	const args = call.args;
	if (!args || typeof args !== 'object' || Array.isArray(args)) return null;
	const raw = args.query;
	if (typeof raw !== 'string') return null;
	const text = raw.replace(/\s+/g, ' ').trim().slice(0, MAX_QUERY_CHARS);
	return text === '' ? null : text;
}

/** Same search, ignoring case and spacing — the model often repeats itself. */
export const queryKey = (query: string): string => query.toLowerCase().replace(/\s+/g, ' ').trim();

/** What the model is told about a call that did not run a search. */
export type SkippedReason = 'empty_query' | 'already_searched' | 'limit_reached' | 'failed';

const SKIPPED_NOTE: Record<SkippedReason, string> = {
	empty_query: 'No search text was given.',
	already_searched: 'That was already searched; the passages are above.',
	limit_reached: 'No more searches are allowed. Answer from what you have.',
	failed: 'The search is unavailable right now. Answer from what you have.',
};

/** The functionResponse body for a call that was not searched. */
export function skippedResponse(reason: SkippedReason): Record<string, unknown> {
	return { passages: [], note: SKIPPED_NOTE[reason] };
}

/**
 * The functionResponse body for a search that ran. Plain passage text only: no
 * image or button URLs ride along, so the "which picture goes with this answer"
 * numbering of the first retrieval stays the only one the pipeline resolves.
 */
export function knowledgeResponse(passages: readonly string[]): Record<string, unknown> {
	const kept = passages
		.map((passage) => passage.replace(/\s+/g, ' ').trim())
		.filter((passage) => passage !== '')
		.slice(0, MAX_TOOL_PASSAGES);
	return kept.length > 0 ? { passages: kept } : { passages: [], note: 'Nothing matched that search.' };
}

/** Appended to the system instruction in `tools` mode. */
export const KNOWLEDGE_TOOL_INSTRUCTION = `# Looking up the knowledge again
The numbered knowledge in the message is what a first search found for the customer's question. When it does not clearly answer the question, call ${KNOWLEDGE_TOOL_NAME} BEFORE telling the customer you do not have the information. Search with other words that mean the same thing (for example branches → locations, address, where to find us; cost → price; open → opening hours), or in another language. Search at most ${MAX_KNOWLEDGE_SEARCHES} times. Say you do not have the information only after the knowledge and your searches both come back without it. Do not call it for greetings, or when the knowledge already answers the question.`;
