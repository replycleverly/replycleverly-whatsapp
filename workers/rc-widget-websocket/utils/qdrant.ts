/**
 * Qdrant vector-search client (REST, fetch-based — no SDK, CF-worker safe).
 *
 * Qdrant is a DERIVED index over `knowledge_document_chunks`: Postgres stays the
 * source of truth, and every chunk's embedding is mirrored to one Qdrant
 * collection keyed by the chunk UUID. Retrieval embeds the rewritten query and
 * searches this collection, filtered hard by `tenant_id` (a multi-tenancy
 * boundary — a leak here is a security incident, not a bug) plus the active /
 * approved / validity-window predicates.
 *
 * Everything here is CONFIG-GATED: with no QDRANT_URL set, `getQdrantConfig`
 * returns null and callers fall back to the legacy whole-KB dump. Nothing in the
 * live answer path changes until the operator provisions Qdrant and flips
 * RETRIEVAL_MODE=qdrant.
 *
 * Env (read via a structural cast so the generated `Env` type never needs hand
 * edits — see `getQdrantConfig`):
 *   QDRANT_URL         - cluster base URL, e.g. https://xyz.qdrant.io:6333
 *   QDRANT_API_KEY     - cluster api key (secret)
 *   QDRANT_COLLECTION  - collection name (default: rc_knowledge_chunks)
 *   RETRIEVAL_MODE     - 'qdrant' enables vector retrieval; anything else = off
 */

import { EMBEDDING_DIM } from './embeddings';
import { createLogger } from './logger';

const log = createLogger('qdrant');

export type QdrantConfig = {
	url: string;
	apiKey: string | null;
	collection: string;
};

/** The subset of env this module reads — kept off the generated `Env` type. */
type QdrantEnvShape = {
	QDRANT_URL?: string;
	QDRANT_API_KEY?: string;
	QDRANT_COLLECTION?: string;
	RETRIEVAL_MODE?: string;
};

const DEFAULT_COLLECTION = 'rc_knowledge_chunks';

function readEnv(env: unknown): QdrantEnvShape {
	return (env ?? {}) as QdrantEnvShape;
}

/**
 * Resolve Qdrant config from env, or null when not configured. Callers treat
 * null as "vector search unavailable → use the whole-KB fallback".
 */
export function getQdrantConfig(env: unknown): QdrantConfig | null {
	const e = readEnv(env);
	const url = e.QDRANT_URL?.trim();
	if (!url) return null;
	return {
		url: url.replace(/\/+$/, ''),
		apiKey: e.QDRANT_API_KEY?.trim() || null,
		collection: e.QDRANT_COLLECTION?.trim() || DEFAULT_COLLECTION,
	};
}

/**
 * True when the operator has opted this environment into Qdrant retrieval
 * (RETRIEVAL_MODE=qdrant) AND a cluster is configured. Both gates must pass, so
 * a misconfigured env silently degrades to the legacy dump instead of erroring.
 */
export function isQdrantRetrievalEnabled(env: unknown): boolean {
	const mode = readEnv(env).RETRIEVAL_MODE?.trim().toLowerCase();
	return mode === 'qdrant' && getQdrantConfig(env) !== null;
}

function headers(cfg: QdrantConfig): Record<string, string> {
	const h: Record<string, string> = { 'Content-Type': 'application/json' };
	if (cfg.apiKey) h['api-key'] = cfg.apiKey;
	return h;
}

async function qdrantFetch(cfg: QdrantConfig, path: string, init: RequestInit, timeoutMs = 3000): Promise<Response> {
	const controller = new AbortController();
	const timer = setTimeout(() => controller.abort(), timeoutMs);
	try {
		return await fetch(`${cfg.url}${path}`, {
			...init,
			headers: { ...headers(cfg), ...(init.headers as Record<string, string>) },
			signal: controller.signal,
		});
	} finally {
		clearTimeout(timer);
	}
}

/** Payload stored alongside each vector — enough to answer without a DB hydrate. */
export type ChunkPayload = {
	tenant_id: string;
	source_type: string | null;
	source_title: string | null;
	content: string;
	content_type: string | null;
	doc_tag: string | null;
	image_url: string | null;
	cta_url: string | null;
	is_active: boolean;
	approval_status: string | null;
	/** Platform switch (knowledge_document_chunks.is_admin_approved). Optional:
	    points written before it existed carry no such field, and an absent field
	    means "not suppressed" — so it is re-checked in code below rather than
	    added to the Qdrant filter, where a missing field would exclude the
	    point outright. */
	is_admin_approved?: boolean;
	/** ISO date (YYYY-MM-DD) or null — validity window start. */
	valid_from: string | null;
	/** ISO date (YYYY-MM-DD) or null — validity window end. */
	valid_until: string | null;
	last_indexed: string | null;
};

export type QdrantSearchHit = {
	id: string;
	score: number;
	payload: ChunkPayload;
};

/**
 * Create the collection if it does not exist (idempotent). Cosine distance +
 * 768 dims to match the Gemini embedding. Also declares payload indexes for the
 * fields we filter on so tenant/validity filtering stays fast. Safe to call
 * before a backfill; a no-op once the collection is present.
 */
export async function ensureCollection(cfg: QdrantConfig): Promise<void> {
	const existing = await qdrantFetch(cfg, `/collections/${cfg.collection}`, { method: 'GET' }, 5000).catch(() => null);
	if (existing && existing.ok) return;

	const createRes = await qdrantFetch(
		cfg,
		`/collections/${cfg.collection}`,
		{
			method: 'PUT',
			body: JSON.stringify({ vectors: { size: EMBEDDING_DIM, distance: 'Cosine' } }),
		},
		10000,
	);
	// 409 = created concurrently; treat as success.
	if (!createRes.ok && createRes.status !== 409) {
		throw new Error(`qdrant_create_collection_${createRes.status}`);
	}

	// Payload indexes for the fields we filter on (best-effort; ignore failures).
	const indexed: { field: string; schema: string }[] = [
		{ field: 'tenant_id', schema: 'keyword' },
		{ field: 'approval_status', schema: 'keyword' },
		{ field: 'content_type', schema: 'keyword' },
		{ field: 'doc_tag', schema: 'keyword' },
		{ field: 'is_active', schema: 'bool' },
		{ field: 'valid_from', schema: 'keyword' },
		{ field: 'valid_until', schema: 'keyword' },
	];
	await Promise.all(
		indexed.map((ix) =>
			qdrantFetch(
				cfg,
				`/collections/${cfg.collection}/index`,
				{ method: 'PUT', body: JSON.stringify({ field_name: ix.field, field_schema: ix.schema }) },
				8000,
			).catch(() => null),
		),
	);
}

export type ChunkPoint = { id: string; vector: number[]; payload: ChunkPayload };

/** Upsert one or more chunk points (id = chunk UUID). No-op on empty input. */
export async function upsertChunkPoints(cfg: QdrantConfig, points: ChunkPoint[]): Promise<void> {
	if (points.length === 0) return;
	const res = await qdrantFetch(
		cfg,
		`/collections/${cfg.collection}/points?wait=true`,
		{ method: 'PUT', body: JSON.stringify({ points }) },
		10000,
	);
	if (!res.ok) {
		const detail = await res.text().catch(() => '');
		throw new Error(`qdrant_upsert_${res.status} ${detail.slice(0, 200)}`.trim());
	}
}

/** Delete chunk points by id (used on soft-delete / deactivate). No-op on empty. */
export async function deleteChunkPoints(cfg: QdrantConfig, ids: string[]): Promise<void> {
	if (ids.length === 0) return;
	const res = await qdrantFetch(
		cfg,
		`/collections/${cfg.collection}/points/delete?wait=true`,
		{ method: 'POST', body: JSON.stringify({ points: ids }) },
		10000,
	);
	if (!res.ok && res.status !== 404) {
		const detail = await res.text().catch(() => '');
		throw new Error(`qdrant_delete_${res.status} ${detail.slice(0, 200)}`.trim());
	}
}

type QdrantFilter = Record<string, unknown>;

/**
 * Build the retrieval filter: hard tenant boundary + active + approved, plus a
 * validity window (valid_from <= today <= valid_until, treating null bounds as
 * open). The validity clauses use Qdrant `is_empty` OR a date-string range;
 * because our dates are zero-padded ISO (YYYY-MM-DD), lexical range == date
 * range. Callers still re-check dates in code as a defensive net.
 */
function buildFilter(tenantId: string, today: string, contentType: string | null): QdrantFilter {
	const must: unknown[] = [
		{ key: 'tenant_id', match: { value: tenantId } },
		{ key: 'is_active', match: { value: true } },
		{ key: 'approval_status', match: { value: 'APPROVED' } },
		// valid_until is null OR >= today
		{
			should: [{ is_empty: { key: 'valid_until' } }, { key: 'valid_until', range: { gte: today } }],
		},
		// valid_from is null OR <= today
		{
			should: [{ is_empty: { key: 'valid_from' } }, { key: 'valid_from', range: { lte: today } }],
		},
	];
	if (contentType) {
		// Soft preference is handled by fusion/rerank, not here; content_type is
		// NOT a hard filter (a wrong label must never hide the right chunk).
	}
	return { must };
}

/**
 * Vector search for a tenant. Returns hits above `scoreThreshold` (cosine
 * similarity in [0,1] after Qdrant's internal normalization), newest-relevant
 * first. Never throws for the caller's sake — on any error it returns [] so the
 * answer path can fall back to the whole-KB dump.
 */
export async function searchChunks(
	cfg: QdrantConfig,
	opts: {
		vector: number[];
		tenantId: string;
		limit: number;
		scoreThreshold: number;
		/** YYYY-MM-DD used for the validity window. */
		today: string;
		contentType?: string | null;
	},
): Promise<QdrantSearchHit[]> {
	try {
		const res = await qdrantFetch(
			cfg,
			`/collections/${cfg.collection}/points/search`,
			{
				method: 'POST',
				body: JSON.stringify({
					vector: opts.vector,
					filter: buildFilter(opts.tenantId, opts.today, opts.contentType ?? null),
					limit: opts.limit,
					with_payload: true,
					score_threshold: opts.scoreThreshold,
				}),
			},
			3000,
		);
		if (!res.ok) {
			log.error('search_failed', { httpStatus: res.status, body: await res.text().catch(() => '') });
			return [];
		}
		const data = (await res.json()) as { result?: { id: string | number; score: number; payload: ChunkPayload }[] };
		const rows = data.result ?? [];
		return (
			rows
				.map((r) => ({ id: String(r.id), score: r.score, payload: r.payload }))
				// Defensive tenant + validity re-check (never serve another tenant's row).
				.filter((r) => r.payload?.tenant_id === opts.tenantId)
				.filter((r) => r.payload?.is_active !== false)
				.filter((r) => r.payload?.is_admin_approved !== false)
				.filter((r) => !r.payload?.valid_until || r.payload.valid_until >= opts.today)
				.filter((r) => !r.payload?.valid_from || r.payload.valid_from <= opts.today)
		);
	} catch (err) {
		log.error('search_error', { error: err });
		return [];
	}
}
