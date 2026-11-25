/**
 * Daily audit-log archival trigger.
 *
 * Cloudflare Cron Trigger (03:30 UTC) → loops the dashboard's batched audit
 * archive endpoint (`/api/cron/audit-archive?days=30&limit=N`) until
 * `done: true`. Each call moves at most BATCH_SIZE `audit_events` rows older
 * than 30 days into R2 as Apache Parquet (partitioned by team + day) and
 * prunes them from Postgres (see lib/audit/archive.ts in the dashboard).
 *
 * The endpoint always processes the OLDEST rows first and deletes them after a
 * successful R2 upload, so the loop is naturally resume-safe: if a run dies
 * midway, the next batch (or tomorrow's trigger) simply picks up whatever is
 * still older than the cutoff. Uploads use a per-batch unique key, so an
 * at-least-once duplicate firing can only write a duplicate object (dedupe by
 * row id at query time), never lose data.
 */

import { createLogger } from './logger';

const log = createLogger('audit_archive');

export interface Env {
	/** Dashboard origin, no trailing slash, e.g. https://app.replycleverly.com */
	APP_URL: string;
	/** Bearer secret the archive route requires — must match the dashboard's CRON_SECRET. */
	CRON_SECRET: string;
}

/** Retention: rows older than this many days are archived. */
const RETENTION_DAYS = 30;
/** Rows archived per endpoint call. */
const BATCH_SIZE = 5000;
/** Wall-clock budget for the whole loop; leftovers roll to tomorrow's run. */
const RUN_BUDGET_MS = 10 * 60_000;

/** Shape of /api/cron/audit-archive's response. */
type ArchiveBatch = {
	ok: boolean;
	archived: number;
	files: number;
	done: boolean;
	error?: string;
};

async function runArchive(env: Env): Promise<void> {
	const deadline = Date.now() + RUN_BUDGET_MS;
	const totals = { batches: 0, archived: 0, files: 0 };

	// The endpoint always takes the oldest remaining rows, so we just call it
	// until it reports done (or we run out of wall-clock budget).
	for (;;) {
		const url = new URL(`${env.APP_URL}/api/cron/audit-archive`);
		url.searchParams.set('days', String(RETENTION_DAYS));
		url.searchParams.set('limit', String(BATCH_SIZE));

		const response = await fetch(url.toString(), {
			method: 'POST',
			headers: { Authorization: `Bearer ${env.CRON_SECRET}` },
		});
		if (!response.ok) {
			// Throw so the invocation is marked failed in observability; unexported
			// rows stay in Postgres and the next run resumes safely.
			throw new Error(`audit archive batch failed: HTTP ${response.status} ${await response.text()}`);
		}
		const batch = (await response.json()) as ArchiveBatch;
		if (!batch.ok) {
			throw new Error(`audit archive batch error: ${batch.error ?? 'unknown'}`);
		}

		totals.batches += 1;
		totals.archived += batch.archived;
		totals.files += batch.files;

		if (batch.done || Date.now() >= deadline) {
			if (!batch.done) {
				log.warn('audit_archive_hit_time_budget_work_remaining', { totals });
			}
			break;
		}
	}

	log.info('audit_archive_complete', { totals });
}

export default {
	async scheduled(_controller: ScheduledController, env: Env, ctx: ExecutionContext): Promise<void> {
		// waitUntil keeps the batch loop alive after the handler returns.
		ctx.waitUntil(runArchive(env));
	},
} satisfies ExportedHandler<Env>;
