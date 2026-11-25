import type { ChatbotScriptRecord } from '../lib/types/supabase.types';
import { createLogger } from './logger';

const log = createLogger('widget_config_cache');

/**
 * KV cache for the database half of the widget config.
 *
 * WHY THIS EXISTS: `widgetMiddleware` runs on EVERY request under `/widget/*`
 * — not just `/widget/config`, but availability polls and `/widget/set-user`
 * too — and each run called `getDefaultWidgetConfig`, which issues two or
 * three PostgREST round trips (the chatbot_scripts↔teams↔organizations join,
 * then the whitelabel plan-permission lookup). Multiplied by every visitor on
 * every customer site, that was the single highest-volume read we make against
 * Supabase, and it re-fetched config that changes only when someone saves the
 * widget wizard.
 *
 * WHAT IS CACHED: only the DB-derived pair `{ script, whitelabelActive }`.
 * The final `WidgetConfig` is deliberately NOT cached — it embeds the
 * per-request `visitor_id`, so caching it would hand one visitor's id to
 * everyone else on that widget token.
 *
 * STALENESS: entries live for CACHE_TTL_SECONDS, and the dashboard purges the
 * key outright whenever it writes to chatbot_scripts (see
 * lib/ai-agent/widget-cache.ts → POST /widget-config/:token/purge). The TTL is
 * the backstop for a purge that fails or a row changed straight in the DB, so
 * the worst case is a widget that stays enabled/disabled for up to a minute
 * longer than the dashboard says. Anything that must take effect instantly —
 * the platform-admin block in particular — should rely on the purge, which is
 * why every chatbot_scripts writer calls it.
 *
 * FAILURE MODE: fail-open. Any KV error (or an unbound namespace, as in local
 * `wrangler dev` without a preview id) is logged and treated as a miss, so the
 * widget keeps serving straight from the database.
 */

/** Bumped when the cached shape changes, so old entries are ignored not misread. */
const CACHE_VERSION = 'v2';

/** KV's minimum accepted expirationTtl is 60s; this is also a sane freshness bound. */
const CACHE_TTL_SECONDS = 60;

export type WidgetConfigSource = {
	script: ChatbotScriptRecord | null;
	whitelabelActive: boolean;
	/** `ai_voice_enabled` plan permission — cached with the script so the voice
	 *  gate costs no extra round trip per visitor poll. */
	voiceActive: boolean;
};

type CacheEnv = { WIDGET_CONFIG_CACHE?: KVNamespace };

function cacheKey(token: string): string {
	return `widget-config:${CACHE_VERSION}:${token}`;
}

/**
 * Cached source for a widget token, or null on a miss.
 *
 * A resolved-but-absent script (unknown/disabled token) is cached too — as
 * `{ script: null }` — so a bot spraying junk tokens cannot turn into a stream
 * of database queries.
 */
export async function readWidgetConfigSource(env: CacheEnv, token: string): Promise<WidgetConfigSource | null> {
	const kv = env.WIDGET_CONFIG_CACHE;
	if (!kv) return null;

	try {
		return await kv.get<WidgetConfigSource>(cacheKey(token), { type: 'json' });
	} catch (error) {
		log.error('read_failed', { token, error });
		return null;
	}
}

export async function writeWidgetConfigSource(env: CacheEnv, token: string, value: WidgetConfigSource): Promise<void> {
	const kv = env.WIDGET_CONFIG_CACHE;
	if (!kv) return;

	try {
		await kv.put(cacheKey(token), JSON.stringify(value), { expirationTtl: CACHE_TTL_SECONDS });
	} catch (error) {
		log.error('write_failed', { token, error });
	}
}

/** Drop a token's entry so the next request re-reads from the database. */
export async function purgeWidgetConfigSource(env: CacheEnv, token: string): Promise<void> {
	const kv = env.WIDGET_CONFIG_CACHE;
	if (!kv) return;

	try {
		await kv.delete(cacheKey(token));
	} catch (error) {
		log.error('purge_failed', { token, error });
	}
}
