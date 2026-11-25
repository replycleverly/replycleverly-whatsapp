/**
 * The business's own description as a knowledge line.
 *
 * "Can I know more about your business?" is the most basic question a visitor
 * asks, and the answer sits in `teams.description` — which reaches the model
 * only as background in the system prompt ("About the business: …"), never as
 * knowledge. Retrieval then fetches whatever mentions the word "business", the
 * sufficiency gate reads those weak matches as "partial", and the directive
 * makes the model announce it lacks the very information it goes on to quote
 * from the system prompt (QA, 2026-09-29: "I don't have that specific
 * information about our business available right now, but I can share that
 * ReplyCleverly is …").
 *
 * So the description is also handed over as the LAST knowledge line: it can be
 * cited, it directly answers the about-us question, and it carries no picture.
 * Dependency-free and unit-tested (`node --experimental-strip-types
 * utils/business-profile.test.ts`).
 */

import type { KnowledgeChunk } from './knowledge.ts';

/** A fixed id so telemetry can tell this line from retrieved rows. */
export const BUSINESS_PROFILE_CHUNK_ID = 'business-profile';

/** Longest description carried; anything past this is background, not an answer. */
const MAX_PROFILE_CHARS = 1200;

/**
 * The description as a chunk, or null when there is none to give. Only worth
 * adding next to retrieved chunks: an empty context is a different prompt (the
 * no-knowledge branch), and this line must not turn it into a full one.
 */
export function businessProfileChunk(description: string | null | undefined): KnowledgeChunk | null {
	const text = typeof description === 'string' ? description.replace(/\s+/g, ' ').trim() : '';
	if (!text) return null;
	const content = text.length > MAX_PROFILE_CHARS ? `${text.slice(0, MAX_PROFILE_CHARS)}…` : text;
	return { id: BUSINESS_PROFILE_CHUNK_ID, content: `About the business: ${content}`, source_type: 'profile' };
}

/** `chunks` plus the profile line at the end, when both exist. Never adds to an empty list. */
export function withBusinessProfile(chunks: KnowledgeChunk[], description: string | null | undefined): KnowledgeChunk[] {
	if (chunks.length === 0) return chunks;
	const profile = businessProfileChunk(description);
	if (!profile) return chunks;
	if (chunks.some((chunk) => chunk.id === profile.id)) return chunks;
	return [...chunks, profile];
}
