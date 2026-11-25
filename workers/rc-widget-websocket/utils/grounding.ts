/**
 * Grounding verification (spec §10) — the last line of defence against a
 * confident hallucination reaching a customer. After generation, a small fast
 * model checks whether every factual claim in the reply is supported by the
 * retrieved evidence.
 *
 * Config-gated by GROUNDING_MODE:
 *   'log'     — verify and record the verdict in telemetry, never alter the reply
 *   'enforce' — on an ungrounded reply, fall back to the team's no-answer text
 *   unset/off — skip entirely (no extra call)
 *
 * Best-effort and FAIL-OPEN: any error returns grounded:true, so a flaky check
 * never suppresses a good answer.
 */

import { GoogleGenAI } from '@google/genai';

import { GEMINI_CONFIG } from './gemini/gemini';
import type { KnowledgeChunk } from './knowledge';
import { createLogger } from './logger';

const log = createLogger('grounding');

export type GroundingMode = 'off' | 'log' | 'enforce';

export function groundingMode(env: unknown): GroundingMode {
	const mode = (env as { GROUNDING_MODE?: string } | null)?.GROUNDING_MODE?.trim().toLowerCase();
	if (mode === 'log' || mode === 'enforce') return mode;
	return 'off';
}

export type GroundingVerdict = { grounded: boolean; unsupportedClaims: string[] };

export async function verifyGrounding(apiKey: string, reply: string, chunks: KnowledgeChunk[]): Promise<GroundingVerdict> {
	const trimmedReply = reply.trim();
	if (!trimmedReply || chunks.length === 0) return { grounded: true, unsupportedClaims: [] };
	try {
		const ai = new GoogleGenAI({ apiKey });
		const evidence = chunks.map((c, i) => `[c${i + 1}] ${(c.content ?? '').replace(/\s+/g, ' ').trim().slice(0, 600)}`).join('\n');
		const prompt = `For each factual claim in the REPLY, decide whether it is directly supported by the EVIDENCE. Ignore greetings, offers to help, and questions — judge only factual assertions about the business (prices, dates, availability, policies, features). Output ONLY JSON: {"grounded": <bool>, "unsupported_claims": [<string>, ...]}. "grounded" is true only if every factual claim is supported.

EVIDENCE:
${evidence}

REPLY:
${trimmedReply}`;

		const res = await ai.models.generateContent({
			model: GEMINI_CONFIG.GENERATION_MODEL,
			contents: prompt,
			config: { temperature: 0, responseMimeType: 'application/json' },
		});
		const raw = (res.text ?? '')
			.replace(/^```(?:json)?/i, '')
			.replace(/```$/i, '')
			.trim();
		const parsed = JSON.parse(raw) as { grounded?: unknown; unsupported_claims?: unknown };
		const grounded = parsed.grounded !== false; // default to grounded unless explicitly false
		const unsupportedClaims = Array.isArray(parsed.unsupported_claims)
			? parsed.unsupported_claims.filter((c): c is string => typeof c === 'string')
			: [];
		return { grounded, unsupportedClaims };
	} catch (err) {
		log.error('check_failed_failing_open_grounded_true', { error: err });
		return { grounded: true, unsupportedClaims: [] };
	}
}
