/**
 * Query embedding via Cloudflare Workers AI `@cf/baai/bge-m3`.
 *
 * Multilingual (100+ languages, notably better Arabic recall than the previous
 * Gemini embedder) and served on-account through the `AI` binding — off Google's
 * overloaded Gemini embedding endpoint.
 *
 * MODEL LOCK-STEP: the ingest side (rc-knowledge-embedder worker) embeds chunks
 * with the SAME model at the SAME dimension. If these drift, cosine similarity
 * is meaningless — change both together, and re-embed the corpus.
 */

import { createLogger } from './logger';

const log = createLogger('embeddings');

export const EMBEDDING_MODEL = '@cf/baai/bge-m3';
/** bge-m3 dense dimension — must match the DB vector(1024) column + Qdrant collection. */
export const EMBEDDING_DIM = 1024;

/**
 * Embed a single text with bge-m3 via the Workers AI binding. bge-m3 is a
 * symmetric model (no query/document task types), so queries and documents are
 * embedded identically.
 */
export async function embedText(ai: Ai, text: string): Promise<number[]> {
	const result = await ai.run(EMBEDDING_MODEL, { text });
	// Embedding mode returns { shape, data: number[][] }. Narrow the output union.
	const data = 'data' in result ? result.data : undefined;
	const vector = Array.isArray(data) ? data[0] : undefined;
	if (!vector?.length) {
		log.error('run_returned_no_embedding', { result });
		throw new Error('bge-m3 returned no embedding');
	}
	return vector;
}
