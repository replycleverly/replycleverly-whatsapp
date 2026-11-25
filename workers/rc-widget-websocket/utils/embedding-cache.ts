import { EMBEDDING_DIM, EMBEDDING_MODEL, embedText } from './embeddings';
import { createLogger } from './logger';

const log = createLogger('embedding_cache');

const CACHE_TTL_SECONDS = 60 * 60 * 24 * 7;

function isNumberArray(value: unknown): value is number[] {
	return Array.isArray(value) && value.every((entry) => typeof entry === 'number');
}

async function buildEmbeddingCacheKey(teamId: string, text: string): Promise<string> {
	// The model + dim are part of the key, so switching embedders (Gemini 768 →
	// bge-m3 1024) automatically invalidates every stale cached vector.
	const payload = `${teamId}:${EMBEDDING_MODEL}:${EMBEDDING_DIM}:${text}`;
	const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(payload));
	const hex = Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
	return `emb:${hex}`;
}

export async function embedWithCache(kv: KVNamespace | undefined, teamId: string, text: string, ai: Ai): Promise<number[]> {
	if (!kv) {
		log.error('embedding_cache_is_not_configured');
		return embedText(ai, text);
	}

	const key = await buildEmbeddingCacheKey(teamId, text);
	const cached = await kv.get(key, 'json');
	if (isNumberArray(cached)) {
		log.info('found_cached_embedding', { teamId, text, key });
		return cached;
	}

	log.info('embedding_text', { teamId, text });
	const vector = await embedText(ai, text);
	log.info('embedding_result', { teamId, text, vector });
	await kv.put(key, JSON.stringify(vector), { expirationTtl: CACHE_TTL_SECONDS });
	log.info('stored_embedding_in_cache', { teamId, text, key });
	return vector;
}
