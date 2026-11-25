/**
 * Expired appointment-hold sweeper.
 *
 * Cloudflare Cron Trigger (every 15 minutes) → loops the dashboard's batched
 * endpoint (`/api/cron/booking-holds?limit=N`) until a run comes back with
 * fewer releases than it asked for, which means nothing is left.
 *
 * ── What a hold is, and why anything has to sweep it
 *
 * When the AI offers a time and a visitor picks it, the slot is written
 * `status = 'hold'` with a short expiry so a second visitor cannot take it
 * mid-conversation. Plenty of chats are then abandoned — the tab closes, the
 * phone rings, nobody answers "shall I confirm?" — and the abandonment is the
 * ABSENCE of a request, so no ordinary code path ever comes back to tidy up.
 *
 * ── This is a BACKSTOP, not the mechanism
 *
 * Correctness does not depend on this worker running, which is deliberate and
 * worth knowing before anyone reaches for a shorter schedule:
 *
 *   - READS ignore a lapsed hold. computeAvailableSlots excludes `hold` rows
 *     past their expiry, so an abandoned hold stops removing a slot from what
 *     the AI offers the moment it lapses — no write needed.
 *   - WRITES clear it. holdSlot and createManualBooking cancel expired holds on
 *     that calendar in the SAME transaction as the insert, because the
 *     `appointments_no_overlap` exclusion constraint cannot skip them itself:
 *     an index predicate must be IMMUTABLE and `now()` is not.
 *
 * So what is left for this worker is calendars NOBODY is booking against, whose
 * lapsed holds would otherwise sit as rows until something touched them and
 * show up as phantom holds in the dashboard and in reporting. Cosmetic, not
 * load-bearing — which is exactly why a scheduler being misconfigured must not
 * be able to break booking, and now cannot.
 *
 * At-least-once firing is harmless: the endpoint's UPDATE matches only rows
 * that are still `hold` and already past expiry, so a duplicate run matches
 * nothing.
 */

import { createLogger } from './logger';

const log = createLogger('booking_holds');

export interface Env {
	/** Dashboard origin, no trailing slash, e.g. https://app.replycleverly.com */
	APP_URL: string;
	/** Bearer secret the sweeper route requires — must match the dashboard's CRON_SECRET. */
	CRON_SECRET: string;
}

/** Holds released per endpoint call. */
const BATCH_SIZE = 500;

/**
 * Wall-clock budget for the whole loop. Generous relative to the work — a
 * normal run releases a handful of rows and exits on the first batch — but it
 * bounds a pathological backlog rather than letting one invocation run away.
 * Leftovers roll to the next firing 15 minutes later.
 */
const RUN_BUDGET_MS = 60_000;

/** Shape of /api/cron/booking-holds's response. */
type SweepBatch = {
	ok: boolean;
	released: number;
	ranAt: string;
	error?: string;
};

async function runSweep(env: Env): Promise<void> {
	const deadline = Date.now() + RUN_BUDGET_MS;
	let batches = 0;
	let released = 0;

	for (;;) {
		const url = new URL(`${env.APP_URL}/api/cron/booking-holds`);
		url.searchParams.set('limit', String(BATCH_SIZE));

		const response = await fetch(url.toString(), {
			method: 'POST',
			headers: { Authorization: `Bearer ${env.CRON_SECRET}` },
		});
		if (!response.ok) {
			// Throw so the invocation is marked failed in observability. Nothing is
			// lost: the holds stay expired-but-unreleased, the booking paths keep
			// ignoring them, and the next firing tries again.
			throw new Error(`booking hold sweep failed: HTTP ${response.status} ${await response.text()}`);
		}

		const batch = (await response.json()) as SweepBatch;
		if (!batch.ok) {
			throw new Error(`booking hold sweep error: ${batch.error ?? 'unknown'}`);
		}

		batches += 1;
		released += batch.released;

		// A short batch means the backlog is drained. The endpoint has no `done`
		// flag because it has no notion of a total — it simply releases the oldest
		// expired holds it can find, so "fewer than we asked for" is the signal.
		if (batch.released < BATCH_SIZE) break;

		if (Date.now() >= deadline) {
			log.warn('booking_holds_hit_time_budget_work_remaining', {
				fn: 'runSweep',
				batches,
				released,
			});
			break;
		}
	}

	// Logged at info even when zero, which is the healthy steady state: a silent
	// worker and a broken worker look identical in Workers Logs otherwise.
	log.info('booking_holds_sweep_complete', {
		fn: 'runSweep',
		status: 'success',
		batches,
		released,
	});
}

export default {
	async scheduled(_controller: ScheduledController, env: Env, ctx: ExecutionContext): Promise<void> {
		// waitUntil keeps the batch loop alive after the handler returns.
		ctx.waitUntil(runSweep(env));
	},
} satisfies ExportedHandler<Env>;
