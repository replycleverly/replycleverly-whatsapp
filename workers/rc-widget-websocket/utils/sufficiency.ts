/**
 * Sufficiency gate (spec §8) — decide, BEFORE generation, whether retrieval
 * actually found an answer. This is what stops the invented / substituted
 * answer: when the specific thing asked for isn't covered, the model must say so
 * rather than dress up a near-match as a match.
 *
 * Deterministic and cheap — it reads the retrieval scores we already have, no
 * extra model call:
 *   sufficient   ≥1 chunk clearly on-topic (top score high), or live/offer data
 *   partial      chunks exist but none strongly on-topic
 *   insufficient nothing usable retrieved and no live/offer/cta context
 *
 * The status is turned into a short directive appended to the generation prompt
 * and recorded in telemetry.
 */

import type { KnowledgeChunk } from './knowledge';

/** Top score at/above which we treat the answer as directly covered. */
export const SUFFICIENT_SCORE = 0.7;

export type SufficiencyStatus = 'sufficient' | 'partial' | 'insufficient';

export type SufficiencyResult = {
	status: SufficiencyStatus;
	reason: string;
};

export function assessSufficiency(input: {
	chunks: KnowledgeChunk[];
	topScore: number | null;
	/** Whether the retriever produced scores at all (qdrant mode). */
	scored: boolean;
	hasLiveData: boolean;
	hasOffers: boolean;
	hasCtas: boolean;
}): SufficiencyResult {
	const { chunks, topScore, scored, hasLiveData, hasOffers, hasCtas } = input;

	// Live system data is authoritative and current — always sufficient.
	if (hasLiveData) return { status: 'sufficient', reason: 'live_data' };

	if (chunks.length === 0) {
		if (hasOffers || hasCtas) return { status: 'partial', reason: 'only_offers_or_ctas' };
		return { status: 'insufficient', reason: 'no_chunks' };
	}

	// Unscored path (whole-KB fallback) can't judge strength — assume the model
	// + Rule 3 handle it; treat as sufficient so we don't over-deflect.
	if (!scored || topScore === null) return { status: 'sufficient', reason: 'unscored_whole_kb' };

	if (topScore >= SUFFICIENT_SCORE) return { status: 'sufficient', reason: 'strong_match' };
	return { status: 'partial', reason: 'weak_match' };
}

/**
 * One-line directive injected into the generation prompt for non-sufficient
 * turns. Empty for 'sufficient' AND for 'partial'.
 *
 * 'partial' used to inject "say plainly that you don't have that specific
 * information". A cosine score cannot tell "close in wording" from "answers the
 * question", so that directive fired on questions the material DID answer, and
 * the model obeyed it against its own reading — QA, 2026-09-29: "I don't have
 * that specific information about our business… but I can share that
 * ReplyCleverly is…". What the material supports is the model's call to make
 * from the material itself; the standing Evidence rules in the system prompt
 * (gemini-templates.ts) say how, on every turn, and `hasNoInfoDisclaimer` below
 * is how a broken rule shows up in the logs. The score keeps its retrieval and
 * telemetry jobs; it no longer writes the reply.
 *
 * 'insufficient' (nothing retrieved at all) is a different fact and keeps its
 * directive: there is no material to judge.
 */
export function sufficiencyDirective(status: SufficiencyStatus): string | null {
	switch (status) {
		case 'insufficient':
			return (
				'Retrieval found nothing that answers this question. Do NOT attempt a factual answer from memory or earlier turns. ' +
				'Follow the No-Answer Behaviour: say you don’t have that information and offer to help further or connect the team.'
			);
		default:
			return null;
	}
}

/**
 * True when a reply tells the customer we lack information — the wording the
 * Evidence rules forbid unless the reply then gives nothing on the topic.
 * Deliberately broad (English and Arabic), so the log over-reports rather than
 * misses; the caller pairs it with the model's own "I answered" report to flag
 * a contradiction, and the count is what we tune the prompt against.
 */
export function hasNoInfoDisclaimer(text: string): boolean {
	if (typeof text !== 'string' || !text.trim()) return false;
	return (
		/\b(?:don['’]?t|do not|doesn['’]?t|does not|didn['’]?t|did not)\s+(?:currently\s+|yet\s+)?have\s+(?:that|this|any|the|enough|much|more|specific|detailed|exact)?\s*(?:specific\s+|detailed\s+|exact\s+)?(?:information|info|details?)\b/i.test(text) ||
		/\b(?:no|not enough|not any)\s+(?:specific\s+|detailed\s+)?(?:information|info|details?)\s+(?:about|on|regarding|available)\b/i.test(text) ||
		/(?:ليس لدي|لا أملك|لا املك|ما عندي|لا تتوفر لدي)\s+(?:أي\s+|اي\s+)?(?:معلومات|تفاصيل)/.test(text)
	);
}
