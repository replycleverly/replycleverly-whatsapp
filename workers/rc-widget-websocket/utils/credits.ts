import { queryPgRead } from './pg';
import { createLogger } from './logger';

const log = createLogger('credits');

/**
 * Credits the org has consumed since the start of the current calendar month
 * (UTC), summed from the credit_usage ledger — the durable source of truth
 * the org-usage DO counter SEEDS from (cold start / month rollover) and
 * RE-SYNCS against every few minutes. Enforcement itself runs on the DO's
 * in-memory counter so the per-message hot path never reads Postgres.
 *
 * Today `credits` is 1 per AI response; when billing switches to token-based
 * pricing this becomes SUM(token_credits) and nothing else changes.
 */
export async function getOrgCreditsUsedThisMonth(env: Env, orgId: string): Promise<number> {
	const result = await queryPgRead<{ total: string }>(
		env,
		`SELECT COALESCE(SUM(credits), 0)::text AS total
		 FROM credit_usage
		 WHERE org_id = $1
		   AND created_at >= (date_trunc('month', now() AT TIME ZONE 'utc') AT TIME ZONE 'utc')`,
		[orgId],
	);

	return parseInt(result?.rows?.[0]?.total ?? '0', 10) || 0;
}

/**
 * Name of the TeamMetadataDO instance holding the org's hot credit counter.
 * Keyed by ORG, because the ai_credits_per_month limit belongs to the org's
 * plan and all its teams share one allowance; falls back to the team id when
 * the org cannot be resolved, so counting never silently disappears.
 *
 * Every caller that reads or increments the allowance MUST route through this,
 * or it would check a different counter than the one chat increments.
 */
export function usageCounterName(orgId: string | null | undefined, teamId: string): string {
	return orgId ? `org-usage:${orgId}` : teamId;
}

/**
 * Read-only monthly-allowance check — "may this org still spend credits?".
 *
 * The counterpart to ChatRoom.incrementAiMessageCount, minus the increment:
 * used by paths that bill AFTER the fact for a variable number of credits
 * (voice calls) rather than one credit per reply, so there is nothing to
 * reserve up front.
 *
 * Fails OPEN on anything other than a definitive 429. This is a pure read, so
 * unlike the check-and-increment there is no counter integrity to protect, and
 * a metadata hiccup taking voice down for every org is a worse outcome than
 * one unbilled-overage call — which still lands in the ledger when it ends.
 */
export async function hasOrgCreditsRemaining(env: Pick<Env, 'TEAM_METADATA'>, teamId: string, orgId: string | null): Promise<boolean> {
	const namespace = env.TEAM_METADATA;
	if (!namespace) {
		log.warn('team_metadata_durable_object_unavailable_allowance_not_checked', { teamId });
		return true;
	}
	const counterName = usageCounterName(orgId, teamId);
	try {
		const stub = namespace.get(namespace.idFromName(counterName));
		const res = await stub.fetch(new Request(`https://metadata.internal/get-ai-msg-count?team_id=${teamId}`, { method: 'GET' }));
		if (res.status === 429) {
			log.info('monthly_ai_credit_allowance_exhausted', { counterName });
			return false;
		}
		if (!res.ok) {
			log.error('allowance_check_failed', { counterName, body: await res.text() });
		}
		return true;
	} catch (error) {
		log.error('allowance_check_errored_allowing', { counterName, error });
		return true;
	}
}

/**
 * Add already-spent credits to the org's hot counter.
 *
 * For paths that write the ledger row themselves instead of going through the
 * check-and-increment gate (voice calls, priced only once they end). Without
 * this the counter would not see that spend until the next ledger re-sync —
 * a multi-minute window in which the allowance check reads a stale, low count
 * and lets further calls through.
 *
 * Best effort: the ledger row is the source of truth and is already written by
 * the time this runs, so a failure here costs freshness, not accuracy — the
 * re-sync picks it up.
 */
export async function recordOrgCreditsSpent(
	env: Pick<Env, 'TEAM_METADATA'>,
	teamId: string,
	orgId: string | null,
	credits: number,
): Promise<void> {
	const namespace = env.TEAM_METADATA;
	if (!namespace || !Number.isInteger(credits) || credits < 1) return;
	const counterName = usageCounterName(orgId, teamId);
	try {
		const stub = namespace.get(namespace.idFromName(counterName));
		const res = await stub.fetch(
			new Request(`https://metadata.internal/add-ai-msg-count?team_id=${teamId}&credits=${credits}`, { method: 'POST' }),
		);
		if (!res.ok) {
			log.error('record_spent_credits_failed', { counterName, body: await res.text() });
		}
	} catch (error) {
		log.error('recording_spent_credits_errored_ledger_re_sync_will_correct', { counterName, error });
	}
}
