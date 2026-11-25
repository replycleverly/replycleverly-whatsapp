/**
 * pgvector retrieval — the Postgres-native vector path (single vector store, no
 * Qdrant). Runs against the READ REPLICA (HYPERDRIVE_READ) so ANN CPU/RAM load
 * stays off the primary.
 *
 * Enabled by RETRIEVAL_MODE=pgvector. Both legs (vector + keyword) call the
 * team-scoped, validity-filtered SQL functions (`match_knowledge_chunks`,
 * `keyword_search_knowledge_chunks`) and are fused with RRF by the caller.
 * Best-effort: any error bubbles to the caller which falls back to the whole-KB
 * dump, so a replica hiccup never fails an answer.
 */

import { queryPgRead, type PgEnv } from './pg';
import type { KeywordChunkHit } from './supabase';
import { createLogger } from './logger';

const log = createLogger('pgvector');

export function isPgVectorRetrievalEnabled(env: unknown): boolean {
	const mode = (env as { RETRIEVAL_MODE?: string } | null)?.RETRIEVAL_MODE?.trim().toLowerCase();
	return mode === 'pgvector';
}

/** A row from match_knowledge_chunks (cosine similarity in [0,1]). */
export type PgVectorRow = {
	id: string;
	content: string | null;
	cta_url: string | null;
	image_url: string | null;
	extracted_content_type: string | null;
	doc_tag: string | null;
	similarity: number;
};

/** pgvector literal for a float array — `[0.1,0.2,...]`. */
function vectorLiteral(embedding: number[]): string {
	return `[${embedding.join(',')}]`;
}

/**
 * Vector (semantic) search via the HNSW-backed match_knowledge_chunks function.
 * `p_content_type` is passed NULL deliberately — the classified label is only a
 * hint, never a hard filter (a wrong label must not hide the right chunk); the
 * ANN ranking + keyword leg handle relevance.
 */
export async function pgVectorSearch(
	env: PgEnv,
	opts: { teamId: string; embedding: number[]; limit: number; threshold: number },
): Promise<PgVectorRow[]> {
	const res = await queryPgRead<PgVectorRow>(
		env,
		`SELECT id, content, cta_url, image_url, extracted_content_type, doc_tag, similarity
		 FROM match_knowledge_chunks($1::uuid, $2::extensions.vector, $3::float8, $4::int, NULL::text)`,
		[opts.teamId, vectorLiteral(opts.embedding), opts.threshold, opts.limit],
	);
	return res.rows;
}

/**
 * Vector search restricted to rows that carry an image. The plain search only
 * fetches the top-K by text similarity, so in a knowledge base with many short
 * text rows a picture can sit far below K and never reach the media slot.
 * Best-effort: returns [] on failure so a missing function never fails an answer.
 */
export async function pgMediaVectorSearch(
	env: PgEnv,
	opts: { teamId: string; embedding: number[]; limit: number; threshold: number },
): Promise<PgVectorRow[]> {
	try {
		const res = await queryPgRead<PgVectorRow>(
			env,
			`SELECT id, content, cta_url, image_url, extracted_content_type, doc_tag, similarity
			 FROM match_knowledge_media_chunks($1::uuid, $2::extensions.vector, $3::float8, $4::int)`,
			[opts.teamId, vectorLiteral(opts.embedding), opts.threshold, opts.limit],
		);
		return res.rows;
	} catch (err) {
		log.error('media_vector_search_failed', { error: err });
		return [];
	}
}

/**
 * Keyword (BM25-style) search via keyword_search_knowledge_chunks, run on the
 * replica alongside the vector leg. Best-effort: returns [] if the function is
 * missing so hybrid degrades to vector-only.
 */
export async function pgKeywordSearch(env: PgEnv, opts: { teamId: string; query: string; limit: number }): Promise<KeywordChunkHit[]> {
	const trimmed = opts.query.trim();
	if (!trimmed) return [];
	try {
		const res = await queryPgRead<{
			id: string;
			content: string | null;
			cta_url: string | null;
			image_url: string | null;
			extracted_content_type: string | null;
			doc_tag: string | null;
			rank: number;
		}>(
			env,
			`SELECT id, content, cta_url, image_url, extracted_content_type, doc_tag, rank
			 FROM keyword_search_knowledge_chunks($1::uuid, $2::text, $3::int)`,
			[opts.teamId, trimmed, opts.limit],
		);
		return res.rows.map((r) => ({
			id: r.id,
			content: r.content ?? '',
			cta_url: r.cta_url ?? undefined,
			image_url: r.image_url ?? undefined,
			extracted_content_type: r.extracted_content_type ?? undefined,
			doc_tag: r.doc_tag ?? undefined,
			rank: typeof r.rank === 'number' ? r.rank : 0,
		}));
	} catch (err) {
		log.error('keyword_search_failed_hybrid_vector_only', { error: err });
		return [];
	}
}
