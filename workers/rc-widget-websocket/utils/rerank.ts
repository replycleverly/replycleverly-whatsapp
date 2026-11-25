/**
 * Cross-encoder-style reranking via a small fast model (Gemini Flash Lite).
 *
 * Fusion (RRF) gives a decent candidate ordering cheaply, but it's still just
 * blending two lexical/semantic signals. Reranking asks a model to score each
 * candidate's ACTUAL relevance to the rewritten query 0–10, which is far more
 * precise than either retriever alone — the difference between "mentions the
 * word" and "answers the question". We then threshold + cap, so generation sees
 * a small, high-precision context (spec §7).
 *
 * Config-gated by RERANK_MODE=on (it adds one model call, ~a few hundred ms).
 * Off ⇒ callers keep the RRF order. Best-effort: any failure returns the input
 * unchanged so retrieval never breaks because reranking hiccuped.
 */

import { GoogleGenAI } from '@google/genai';

import { GEMINI_CONFIG } from './gemini/gemini';
import type { KnowledgeChunk } from './knowledge';
import { createLogger } from './logger';

const log = createLogger('rerank');

/** Relevance in [0,1]; candidates below this are dropped (spec: 0.5). */
export const RERANK_SCORE_THRESHOLD = 0.5;

export function isRerankEnabled(env: unknown): boolean {
	const mode = (env as { RERANK_MODE?: string } | null)?.RERANK_MODE?.trim().toLowerCase();
	return mode === 'on';
}

type ScoreRow = { index: number; score: number };

function parseScores(raw: string): ScoreRow[] {
	// The model is asked for a bare JSON array of {index, score}. Strip any
	// accidental fencing and parse defensively.
	const cleaned = raw
		.replace(/^```(?:json)?/i, '')
		.replace(/```$/i, '')
		.trim();
	try {
		const parsed = JSON.parse(cleaned) as unknown;
		if (!Array.isArray(parsed)) return [];
		return parsed
			.map((r): ScoreRow | null => {
				if (!r || typeof r !== 'object') return null;
				const o = r as Record<string, unknown>;
				const index = typeof o.index === 'number' ? o.index : Number(o.index);
				const score = typeof o.score === 'number' ? o.score : Number(o.score);
				if (!Number.isFinite(index) || !Number.isFinite(score)) return null;
				return { index, score };
			})
			.filter((r): r is ScoreRow => r !== null);
	} catch {
		return [];
	}
}

/**
 * Rerank candidates against the query, returning them sorted by model relevance
 * and filtered to those at/above `threshold`. On any error returns the input
 * order untouched (best-effort). Scores are written onto the returned chunks.
 */
export async function rerankChunks(
	apiKey: string,
	query: string,
	candidates: KnowledgeChunk[],
	threshold: number = RERANK_SCORE_THRESHOLD,
): Promise<KnowledgeChunk[]> {
	if (candidates.length <= 1) return candidates;
	try {
		const ai = new GoogleGenAI({ apiKey });
		const list = candidates.map((c, i) => `[${i}] ${(c.content ?? '').replace(/\s+/g, ' ').trim().slice(0, 500)}`).join('\n');
		const prompt = `You score how well each PASSAGE answers the QUESTION. Output ONLY a JSON array of {"index": <int>, "score": <0-10>} for every passage, no prose.
A score of 10 = directly and completely answers the question; 0 = irrelevant. Judge relevance to the QUESTION only, not writing quality.

QUESTION: ${query.replace(/\s+/g, ' ').trim().slice(0, 500)}

PASSAGES:
${list}`;

		const res = await ai.models.generateContent({
			model: GEMINI_CONFIG.GENERATION_MODEL,
			contents: prompt,
			config: { temperature: 0, responseMimeType: 'application/json' },
		});
		const text = res.text ?? '';
		const scores = parseScores(text);
		if (scores.length === 0) return candidates;

		const byIndex = new Map<number, number>();
		for (const s of scores) byIndex.set(s.index, s.score / 10);

		const scored = candidates
			.map((chunk, i) => ({ chunk, score: byIndex.get(i) ?? 0 }))
			.filter((r) => r.score >= threshold)
			.sort((a, b) => b.score - a.score)
			.map((r) => ({ ...r.chunk, score: r.score }));

		// If the threshold nuked everything (model was harsh / off-format), keep
		// the original candidates rather than starve generation.
		return scored.length > 0 ? scored : candidates;
	} catch (err) {
		log.error('keeping_fusion_order_failed', { error: err });
		return candidates;
	}
}
