/**
 * Knowledge retrieval strategy — the seam between the vector paths and the
 * legacy whole-KB dump. Selected by RETRIEVAL_MODE:
 *
 *   'pgvector' — Postgres is the single vector store (recommended). Vector search
 *                (HNSW-backed match_knowledge_chunks) + keyword search run on the
 *                READ REPLICA, then fuse. No external dependency, no sync.
 *   'qdrant'   — external Qdrant collection (kept for scale; needs the sync job).
 *   anything else — the legacy whole-KB dump.
 *
 * Both vector modes then RRF-fuse with the keyword leg, dedupe, optionally rerank
 * and cap to RETRIEVAL_CHUNK_CAP. Any failure or empty result falls back to
 * `wholeKbRetrieval`, so a misconfigured/unavailable vector store degrades to the
 * old answer quality rather than erroring.
 */

import type { SupabaseClient } from '@supabase/supabase-js';

import { embedWithCache } from './embedding-cache';
import type { KnowledgeChunk } from './knowledge';
import type { PgEnv } from './pg';
import { isPgVectorRetrievalEnabled, pgKeywordSearch, pgMediaVectorSearch, pgVectorSearch, type PgVectorRow } from './pgvector';
import { getQdrantConfig, isQdrantRetrievalEnabled, searchChunks, type ChunkPayload } from './qdrant';
import { isRerankEnabled, rerankChunks } from './rerank';
import { keywordLegWeight } from './keyword-terms';
import { reserveMediaSlot } from './rich-media';
import { getAllApprovedKnowledgeChunks, getKnowledgeChunksBasedOnContentType, keywordSearchChunks, type KeywordChunkHit } from './supabase';
import { createLogger } from './logger';

const log = createLogger('retrieval');

/** Vector / keyword candidates pulled per retriever before fusion. */
export const RETRIEVAL_TOP_K = 20;
/** Fused candidates kept before rerank (spec §7: rerank the top ~30). */
export const FUSION_CANDIDATE_CAP = 30;
/** Max chunks handed to generation — small, high-precision context (spec §7). */
export const RETRIEVAL_CHUNK_CAP = 8;
/** Cosine floor for a chunk to be considered at all. Below this it's noise. */
export const VECTOR_SCORE_FLOOR = 0.3;
/**
 * Image-only candidates fetched for the reserved media slot. No score margin
 * against the text hits: similarity cannot tell "close in wording" from "this
 * picture answers the question" (every image in a one-product knowledge base is
 * close to every question), so the best image line is always OFFERED and the
 * model decides whether its picture fits (`image_lines`).
 */
export const MEDIA_TOP_K = 3;
/** Reciprocal Rank Fusion constant (spec §5.2). */
export const RRF_K = 60;

export type RetrievalResult = {
	chunks: KnowledgeChunk[];
	/** Which path produced these chunks — telemetry + downstream gating. */
	mode: 'pgvector' | 'qdrant' | 'whole_kb';
	/** Best cosine similarity (vector modes only) — feeds the sufficiency gate. */
	topScore: number | null;
	/** Source types that contributed hits — telemetry. */
	sourcesSearched: string[];
};

/** A scored vector-search hit, source-neutral so pgvector + Qdrant share fusion. */
export type VectorHit = { id: string; score: number; chunk: KnowledgeChunk };

function payloadToChunk(id: string, score: number, payload: ChunkPayload): KnowledgeChunk {
	return {
		id,
		content: payload.content ?? '',
		image_url: payload.image_url ?? undefined,
		cta_url: payload.cta_url ?? undefined,
		extracted_content_type: payload.content_type ?? undefined,
		doc_tag: payload.doc_tag ?? undefined,
		source_type: payload.source_type ?? undefined,
		score,
	};
}

function keywordHitToChunk(hit: KeywordChunkHit): KnowledgeChunk {
	return {
		id: hit.id,
		content: hit.content ?? '',
		image_url: hit.image_url,
		cta_url: hit.cta_url,
		extracted_content_type: hit.extracted_content_type,
		doc_tag: hit.doc_tag,
	};
}

/** Build a chunk from a pgvector row (cosine similarity carried as score). */
function pgRowToChunk(row: PgVectorRow): KnowledgeChunk {
	return {
		id: row.id,
		content: row.content ?? '',
		image_url: row.image_url ?? undefined,
		cta_url: row.cta_url ?? undefined,
		extracted_content_type: row.extracted_content_type ?? undefined,
		doc_tag: row.doc_tag ?? undefined,
		source_type: 'vector',
		score: row.similarity,
	};
}

/** Today's date as YYYY-MM-DD (UTC) for the validity window. */
function todayIso(): string {
	return new Date().toISOString().slice(0, 10);
}

/** Normalized content key for near-duplicate collapse (same offer in doc + web). */
function dedupeKey(chunk: KnowledgeChunk): string {
	return (chunk.content ?? '').toLowerCase().replace(/\s+/g, ' ').trim().slice(0, 200);
}

/**
 * Fuse the vector and keyword rankings with Reciprocal Rank Fusion:
 * score(doc) = Σ_retrievers 1 / (RRF_K + rank). Rank is 1-based per list. The
 * chunk body/metadata is taken from the vector payload when present (it carries
 * source_type), else from the keyword row. Returns candidates sorted by fused
 * score, near-duplicates collapsed (freshest-by-rank kept).
 *
 * `keywordWeight` scales the keyword leg (utils/keyword-terms.ts): at 0.5 a
 * keyword rank 1 is worth less than a vector rank 20, so a row only the keyword
 * leg found lands below the whole vector list, while a row both legs found is
 * still lifted.
 */
export function fuseRrf(vectorHits: VectorHit[], keywordHits: KeywordChunkHit[], keywordWeight = 1): KnowledgeChunk[] {
	const fused = new Map<string, { chunk: KnowledgeChunk; score: number }>();

	const add = (id: string, chunk: KnowledgeChunk, rank: number, weight = 1) => {
		const contribution = weight / (RRF_K + rank);
		const existing = fused.get(id);
		if (existing) {
			existing.score += contribution;
			// Prefer a body that actually has content / a source_type.
			if (!existing.chunk.content && chunk.content) existing.chunk.content = chunk.content;
			if (!existing.chunk.source_type && chunk.source_type) existing.chunk.source_type = chunk.source_type;
		} else {
			fused.set(id, { chunk: { ...chunk }, score: contribution });
		}
	};

	vectorHits.forEach((hit, i) => add(hit.id, { ...hit.chunk, score: hit.score }, i + 1));
	if (keywordWeight > 0) {
		keywordHits.forEach((hit, i) => add(hit.id, keywordHitToChunk(hit), i + 1, keywordWeight));
	}

	const ranked = Array.from(fused.values())
		.sort((a, b) => b.score - a.score)
		.map((r) => ({ ...r.chunk, score: r.chunk.score ?? r.score }));

	// Collapse near-identical bodies, keeping the higher-ranked occurrence.
	const seenKeys = new Set<string>();
	const deduped: KnowledgeChunk[] = [];
	for (const chunk of ranked) {
		if (!chunk.content?.trim()) continue;
		const key = dedupeKey(chunk);
		if (seenKeys.has(key)) continue;
		seenKeys.add(key);
		deduped.push(chunk);
	}
	return deduped;
}

/**
 * Legacy retrieval: content-type-matched chunks lead (ordering hint), the rest
 * of the approved KB follows. Deduped by id. This is the fallback and the
 * whole-KB safety net.
 */
export async function wholeKbRetrieval(supabase: SupabaseClient, teamId: string, contentType: string | null): Promise<KnowledgeChunk[]> {
	const typedChunks = contentType ? await getKnowledgeChunksBasedOnContentType(supabase, { teamId, contentType }) : [];
	const wholeKbChunks = await getAllApprovedKnowledgeChunks(supabase, { teamId });
	const seen = new Set<string>();
	return [...typedChunks, ...wholeKbChunks].filter((chunk) => {
		if (seen.has(chunk.id)) return false;
		seen.add(chunk.id);
		return true;
	});
}

/**
 * Retrieve knowledge chunks for a turn. Qdrant-first with a whole-KB fallback.
 * Never throws for retrieval reasons — a failed vector search degrades to the
 * dump rather than failing the answer.
 */
export async function retrieveKnowledgeChunks(params: {
	env: unknown;
	supabase: SupabaseClient;
	apiKey: string;
	teamId: string;
	searchQuery: string;
	contentType: string | null;
	kvEmbeddingCache?: KVNamespace;
}): Promise<RetrievalResult> {
	const { env, supabase, apiKey, teamId, searchQuery, contentType, kvEmbeddingCache } = params;

	// Shared tail: fuse vector + keyword, dedupe, optional rerank, cap. Returns
	// null when nothing usable was found (caller then hits the whole-KB fallback).
	const finishHybrid = async (
		vectorHits: VectorHit[],
		keywordHits: KeywordChunkHit[],
		mode: 'pgvector' | 'qdrant',
		mediaHits: VectorHit[] = [],
	): Promise<RetrievalResult | null> => {
		if (vectorHits.length === 0 && keywordHits.length === 0) return null;
		const keywordWeight = keywordLegWeight(searchQuery);
		if (keywordHits.length > 0 && keywordWeight < 1) {
			log.info('keyword_leg_demoted', { teamId, keywordWeight, keywordHits: keywordHits.length });
		}
		const fused = fuseRrf(vectorHits, keywordHits, keywordWeight).slice(0, FUSION_CANDIDATE_CAP);
		const reranked = isRerankEnabled(env) ? await rerankChunks(apiKey, searchQuery, fused) : fused;
		const ordered = reranked.filter((c) => c.content.trim() !== '');
		const selected = ordered.slice(0, RETRIEVAL_CHUNK_CAP);
		if (selected.length === 0) return null;
		const sourcesSearched: string[] = [];
		if (vectorHits.length > 0) sourcesSearched.push('vector');
		if (keywordHits.length > 0) sourcesSearched.push('keyword');
		// Read the strength off the ranking BEFORE the media reservation swaps a
		// lower-ranked chunk in — topScore answers "did retrieval find this?", and
		// the reserved seat must not flatter or spoil that verdict.
		const topScore = selected[0].score ?? (vectorHits.length > 0 ? vectorHits[0].score : null);
		// The model is OFFERED several pictures (rich-media.ts reserveMediaSlot) and
		// picks the one that fits — one seat decided by a text score kept handing it
		// an "API & Webhooks" icon for "what products do you offer?" (QA, 2026-09-29).
		// The dedicated image search goes first: it ranks pictures against each
		// other; `ordered` only ranks text and is the fallback.
		const chunks = reserveMediaSlot(selected, [...mediaHits.map((hit) => hit.chunk), ...ordered]);
		if (chunks !== selected) {
			log.info('media_slot_reserved', { teamId, chunkIds: chunks.slice(selected.length).map((chunk) => chunk.id) });
		}
		return { chunks, mode, topScore, sourcesSearched };
	};

	// pgvector — Postgres is the single vector store; search runs on the replica.
	if (isPgVectorRetrievalEnabled(env)) {
		try {
			const pgEnv = env as PgEnv;
			const vector = await embedWithCache(kvEmbeddingCache, teamId, searchQuery, (env as { AI: Ai }).AI);
			const [rows, keywordHits, mediaRows] = await Promise.all([
				pgVectorSearch(pgEnv, { teamId, embedding: vector, limit: RETRIEVAL_TOP_K, threshold: VECTOR_SCORE_FLOOR }),
				pgKeywordSearch(pgEnv, { teamId, query: searchQuery, limit: RETRIEVAL_TOP_K }),
				pgMediaVectorSearch(pgEnv, { teamId, embedding: vector, limit: MEDIA_TOP_K, threshold: VECTOR_SCORE_FLOOR }),
			]);
			const vectorHits: VectorHit[] = rows.map((r) => ({ id: r.id, score: r.similarity, chunk: pgRowToChunk(r) }));
			const mediaHits: VectorHit[] = mediaRows.map((r) => ({ id: r.id, score: r.similarity, chunk: pgRowToChunk(r) }));
			const result = await finishHybrid(vectorHits, keywordHits, 'pgvector', mediaHits);
			if (result) return result;
			log.info('pgvector_returned_no_usable_hits_falling_back_whole_kb', { teamId });
		} catch (err) {
			log.error('pgvector_path_failed_falling_back_whole_kb', { error: err });
		}
	}

	if (isQdrantRetrievalEnabled(env)) {
		const cfg = getQdrantConfig(env);
		if (cfg) {
			try {
				// Hybrid: vector (semantic) + keyword (BM25) run in parallel, then
				// fuse. The embed feeds the vector leg; the raw query feeds keyword.
				const vector = await embedWithCache(kvEmbeddingCache, teamId, searchQuery, (env as { AI: Ai }).AI);
				const [qdrantHits, keywordHits] = await Promise.all([
					searchChunks(cfg, {
						vector,
						tenantId: teamId,
						limit: RETRIEVAL_TOP_K,
						scoreThreshold: VECTOR_SCORE_FLOOR,
						today: todayIso(),
						contentType,
					}),
					keywordSearchChunks(supabase, teamId, searchQuery, RETRIEVAL_TOP_K).catch(() => [] as KeywordChunkHit[]),
				]);
				const vectorHits: VectorHit[] = qdrantHits.map((h) => ({
					id: h.id,
					score: h.score,
					chunk: payloadToChunk(h.id, h.score, h.payload),
				}));
				const result = await finishHybrid(vectorHits, keywordHits, 'qdrant');
				if (result) return result;
				log.info('hybrid_returned_no_usable_hits_falling_back_whole_kb', { teamId });
			} catch (err) {
				log.error('qdrant_path_failed_falling_back_whole_kb', { error: err });
			}
		}
	}

	const chunks = await wholeKbRetrieval(supabase, teamId, contentType);
	return { chunks, mode: 'whole_kb', topScore: null, sourcesSearched: ['knowledge_base'] };
}
