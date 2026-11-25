/**
 * Daily ref-link re-crawl trigger.
 *
 * Cloudflare Cron Trigger (07:00 UTC = 10:00 UTC+3) → loops the dashboard's
 * batched endpoint (`/api/cron/refresh-knowledge-links?limit=N&cursor=…`) until
 * `done: true`. Each call re-triggers at most BATCH_SIZE live knowledge URLs
 * (doc_tag=REFLINK anchors where is_deleted = false AND is_active = true),
 * handing each back to the Cloud Run knowledge-doc-handler to re-crawl the page
 * and refresh its extracted chunks. All the crawl/extract logic lives in Cloud
 * Run; this worker (and the dashboard endpoint) only *drives* the re-index.
 *
 * The endpoint paginates by anchor id, so a batch never re-triggers a link an
 * earlier batch already handled. The run is also resume-safe: re-crawls are
 * idempotent (Cloud Run upserts each anchor's chunks in place), so if a run dies
 * midway tomorrow's trigger simply refreshes everything again.
 *
 * Cron Triggers are at-least-once — a rare duplicate firing is harmless because
 * a re-crawl only rewrites the same chunks.
 */

import { createLogger } from "./logger";

const log = createLogger("knowledge_link_refresh");

export interface Env {
  /** Dashboard origin, no trailing slash, e.g. https://app.replycleverly.com */
  APP_URL: string;
  /** Bearer secret the cron route requires — must match the dashboard's CRON_SECRET. */
  CRON_SECRET: string;
}

/** Anchors re-triggered per endpoint call. */
const BATCH_SIZE = 50;
/** Wall-clock budget for the whole loop; leftovers roll to tomorrow's run. */
const RUN_BUDGET_MS = 10 * 60_000;

/** Shape of /api/cron/refresh-knowledge-links's response. */
type RefreshBatch = {
  ok: boolean;
  triggered: number;
  nextCursor: string | null;
  done: boolean;
};

async function refreshReflinks(env: Env): Promise<void> {
  try {
    const deadline = Date.now() + RUN_BUDGET_MS;
    const totals = { batches: 0, triggered: 0 };
    let cursor: string = "";

    do {
      const url = new URL(
        `${env.APP_URL.replace(/\/$/, "")}/api/cron/refresh-knowledge-links`,
      );
      url.searchParams.set("limit", String(BATCH_SIZE));
      if (cursor) url.searchParams.set("cursor", cursor);

      const response = await fetch(url.toString(), {
        method: "POST",
        headers: { Authorization: `Bearer ${env.CRON_SECRET}` },
      });
      if (!response.ok) {
        // Throw so the invocation is marked failed in observability; anchors not
        // yet re-triggered stay live and tomorrow's run (or a manual re-trigger)
        // refreshes them.
        // A body can only be read once — read it into a variable and reuse it.
        const body = await response.text();
        log.error("refresh_batch_failed", {
          url: url.toString(),
          httpStatus: response.status,
          body,
        });
        throw new Error(
          `refresh batch failed: HTTP ${response.status} ${body}`,
        );
      }
      const batch = (await response.json()) as RefreshBatch;

      totals.batches += 1;
      totals.triggered += batch.triggered;

      cursor = batch.done ? "" : (batch.nextCursor ?? "");
    } while (cursor && Date.now() < deadline);

    if (cursor) {
      log.warn("reflink_refresh_hit_time_budget_work_remaining", {
        cursor,
        ...totals,
      });
    }
    log.info("reflink_refresh_complete", { totals });
  } catch (error) {
    log.error("refresh_reflinks_failed", { error });
    throw error;
  }
}

export default {
  async scheduled(
    _controller: ScheduledController,
    env: Env,
    ctx: ExecutionContext,
  ): Promise<void> {
    // waitUntil keeps the batch loop alive after the handler returns.
    ctx.waitUntil(refreshReflinks(env));
  },
} satisfies ExportedHandler<Env>;
