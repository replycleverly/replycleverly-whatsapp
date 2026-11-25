import type { SupabaseClient } from '@supabase/supabase-js';
import { createLogger } from './logger';

const log = createLogger('knowledge');

export const RAG_CONFIG = {
	MATCH_COUNT: 10,
	SIMILARITY_THRESHOLD: 0.5,
} as const;

export type KnowledgeChunk = {
	id: string;
	content: string;
	cta_url?: string;
	image_url?: string;
	extracted_content_type?: string;
	/** Set on content-type chunks so the plan gate can drop offer/upsell rows. */
	doc_tag?: string;
	/** Retrieval relevance score (cosine/fused/rerank) when it came from a
	 *  scored retriever; absent for the whole-KB dump. Feeds the sufficiency gate. */
	score?: number;
	/** Origin of the chunk (document|faq|website|chat|image|cta) — telemetry. */
	source_type?: string;
};

/**
 * Premium-plan content gate for knowledge chunks. Images, CTAs, and
 * offers/upsells are premium-only (the `ai_image_responses_enabled` permission).
 * On non-premium plans (`imageEnabled = false`) this strips rich media
 * (`image_url` / `cta_url`) and drops offer/upsell chunks — identified by
 * `doc_tag IN ('PROMO','UPSELL')`. Offers delivered via the separate offers
 * array are gated by the caller (cleared when not premium).
 */
export function gateChunksForPlan(chunks: KnowledgeChunk[], imageEnabled: boolean): KnowledgeChunk[] {
	if (imageEnabled) return chunks;
	return chunks
		.filter((chunk) => chunk.doc_tag !== 'PROMO' && chunk.doc_tag !== 'UPSELL')
		.map((chunk) => ({ ...chunk, image_url: undefined, cta_url: undefined }));
}

function isRecord(value: unknown): value is Record<string, unknown> {
	return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function parseRpcChunkRow(row: unknown): KnowledgeChunk | null {
	if (!isRecord(row)) {
		return null;
	}

	const { id, content, cta_url, image_url } = row;
	if (typeof id !== 'string' || typeof content !== 'string') {
		return null;
	}

	const chunk: KnowledgeChunk = { id, content };

	if (typeof cta_url === 'string') {
		chunk.cta_url = cta_url;
	}
	if (typeof image_url === 'string') {
		chunk.image_url = image_url;
	}

	return chunk;
}

export async function searchKnowledge(
	supabase: SupabaseClient,
	teamId: string,
	embedding: number[],
	threshold: number,
	matchCount: number = RAG_CONFIG.MATCH_COUNT,
	contentType: string | null = null,
): Promise<KnowledgeChunk[]> {
	const params: Record<string, unknown> = {
		p_team_id: teamId,
		p_embedding: embedding,
		p_threshold: threshold,
		p_match_count: matchCount,
	};
	log.info('searching_for_chunks', { teamId, embedding, threshold, matchCount, contentType });
	if (contentType !== null) {
		params.p_content_type = contentType;
	}
	const { data, error } = await supabase.rpc('match_knowledge_chunks', params);

	if (error) {
		log.error('match_knowledge_chunks_failed', { error });
		return [];
	}

	log.info('match_knowledge_chunks_response', { data });
	if (!Array.isArray(data)) {
		log.error('match_knowledge_chunks_response_is_not_array', { data });
		return [];
	}

	return data.map((row) => parseRpcChunkRow(row)).filter((chunk): chunk is KnowledgeChunk => chunk != null);
}
