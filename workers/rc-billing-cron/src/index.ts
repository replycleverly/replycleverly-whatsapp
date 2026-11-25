/**
 * Daily recurring-billing trigger.
 *
 * Cloudflare Cron Trigger (03:00 UTC) → loops the dashboard's batched billing
 * endpoint (`/api/cron/billing?limit=N&cursor=…`) until `done: true`. Each
 * call charges at most BATCH_SIZE due subscriptions via SkipCash MIT (see
 * lib/billing/skipcash-billing.ts in the dashboard), keeping every single
 * invocation — this worker's and the app's — far inside Workers subrequest
 * and duration limits regardless of how many renewals are due.
 *
 * The endpoint paginates by row id, so a charge failure inside today's loop
 * is never re-attempted by a later batch (the dunning policy is one attempt
 * per day). The loop is also resume-safe: successful charges advance
 * next_charge_at, so if a run dies midway, tomorrow's trigger just picks up
 * the leftovers.
 *
 * Cron Triggers are at-least-once — a rare duplicate firing is harmless
 * because every billing side effect is invoice-gated (idempotent per
 * SkipCash payment id).
 *
 * Tracing: each invocation mints a run id and sends `<runId>.b<n>` as
 * `x-request-id` on every batch. The dashboard logs against that same id and
 * stores it on each row it touches (`request_payload.lastBillingRun`), so one
 * id ties this worker's logs, the app's logs, and the DB row together.
 */

import { createLogger } from "./logger";

const log = createLogger("billing_cron");

export interface Env {
  /** Dashboard origin, no trailing slash, e.g. https://app.replycleverly.com */
  APP_URL: string;
  /** Bearer secret the billing route requires — must match the dashboard's CRON_SECRET. */
  CRON_SECRET: string;
}

/** Due rows charged per endpoint call. */
const BATCH_SIZE = 25;
/** Wall-clock budget for the whole loop; leftovers roll to tomorrow's run. */
const RUN_BUDGET_MS = 10 * 60_000;

/** Shape of /api/cron/billing's response (BillingRunSummary + ok/tookMs). */
type BillingBatch = {
  ok: boolean;
  requestId: string;
  tookMs: number;
  due: number;
  charged: number;
  failed: number;
  expired: number;
  errors: string[];
  nextCursor: string | null;
  done: boolean;
};

/** Id shared by every log line and batch of one invocation. */
function newRunId(): string {
  return `bill_${crypto.randomUUID()}`;
}

async function runBilling(env: Env, runId: string): Promise<void> {
  // Every line of this run carries the run id, so one query pulls the whole
  // invocation — and the same id ties it to the dashboard's logs and rows.
  const runLog = log.child({ runId });
  const startedAt = Date.now();
  const deadline = startedAt + RUN_BUDGET_MS;
  const totals = { batches: 0, due: 0, charged: 0, failed: 0, expired: 0 };
  let cursor: string = "";
  let batchNo = 0;

  const cronSecret = env.CRON_SECRET;
  if (typeof cronSecret !== "string" || cronSecret.trim().length === 0) {
    runLog.error("cron_secret_missing", { status: "error" });
    return;
  }

  do {
    batchNo += 1;
    // One id per batch, sharing the run's prefix: the dashboard logs it and
    // stamps it on the rows this batch charged, so a row points back at the
    // exact request that touched it.
    const requestId = `${runId}.b${batchNo}`;

    let url: URL;
    try {
      url = new URL(`${env.APP_URL}/api/cron/billing`);
    } catch (error) {
      runLog.error("invalid_app_url", { appUrl: env.APP_URL, error, status: "error" });
      return;
    }
    url.searchParams.set("limit", String(BATCH_SIZE));
    if (cursor) url.searchParams.set("cursor", cursor);

    runLog.info("batch_started", { batchNo, requestId, cursor, url: url.toString() });

    const response = await fetch(url.toString(), {
      method: "POST",
      headers: {
        Authorization: `Bearer ${cronSecret}`,
        "x-request-id": requestId,
      },
    });
    if (!response.ok) {
      // Stop here: rows not yet processed stay due, and tomorrow's run (or a
      // manual re-trigger) resumes safely from the same cursor.
      let body = "";
      try {
        body = await response.text();
      } catch {
        body = "<unreadable body>";
      }
      runLog.error("batch_failed", {
        batchNo,
        requestId,
        cursor,
        httpStatus: response.status,
        body: body.slice(0, 2000),
        status: "error",
        ...totals,
      });
      return;
    }

    const batch = (await response.json()) as BillingBatch;
    // The app echoes the id it actually traced by — log it in case something
    // upstream (a proxy) replaced ours.
    runLog.info("batch_completed", {
      batchNo,
      requestId: batch.requestId ?? requestId,
      tookMs: batch.tookMs,
      due: batch.due,
      charged: batch.charged,
      failed: batch.failed,
      expired: batch.expired,
      done: batch.done,
      status: "success",
    });

    totals.batches += 1;
    totals.due += batch.due;
    totals.charged += batch.charged;
    totals.failed += batch.failed;
    totals.expired += batch.expired;
    if (batch.errors.length > 0) {
      runLog.warn("batch_charge_errors", { batchNo, requestId, errors: batch.errors });
    }

    cursor = batch.done ? "" : (batch.nextCursor ?? "");
  } while (cursor && Date.now() < deadline);

  if (cursor) {
    runLog.warn("time_budget_exhausted", { cursor, ...totals });
  }
  runLog.info("run_completed", { ...totals, durationMs: Date.now() - startedAt, status: "success" });
}

export default {
  async scheduled(
    _controller: ScheduledController,
    env: Env,
    ctx: ExecutionContext,
  ): Promise<void> {
    const runId = newRunId();
    log.info("run_started", { runId, appUrl: env.APP_URL, batchSize: BATCH_SIZE });
    // waitUntil keeps the batch loop alive after the handler returns.
    ctx.waitUntil(runBilling(env, runId));
  },
} satisfies ExportedHandler<Env>;
