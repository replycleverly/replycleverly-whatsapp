/**
 * Channel token re-mirror trigger.
 *
 * Cloudflare Cron Trigger (every 6 hours) → loops the dashboard's batched
 * endpoint (`/api/cron/refresh-channel-tokens?limit=N&cursor=…`) until
 * `done: true`. Each call re-reads at most BATCH_SIZE Nango connections behind a
 * short-lived-token channel (TikTok: 24-hour access tokens), which makes Nango
 * refresh them, and rewrites the Vault copy the chat worker sends with. All the
 * Nango/Vault logic lives in the dashboard (lib/channels/token-refresh.ts); this
 * worker only *drives* it.
 *
 * Why it exists: Nango sends no webhook on a successful refresh, so without a
 * schedule the Vault token would expire a day after connecting. The first batch
 * of each run also re-copies every Nango channel's platform app secret into
 * Vault (lib/channels/platform-app-secrets.ts), which the chat worker verifies
 * inbound webhooks with — so a secret rotated in Nango lands within one run.
 *
 * A second cron (every 15 minutes) re-mirrors only YouTube: Google access tokens
 * live one hour and the widget worker's comment poller reads the Vault copy.
 *
 * Every 6 hours keeps three spare runs inside a token's 24-hour life, so a
 * failed run never lets a channel go quiet. Cron Triggers are at-least-once — a
 * duplicate firing just re-mirrors the same token.
 */

import { createLogger } from "./logger";

const log = createLogger("channel_token_refresh");

export interface Env {
  /** Dashboard origin, no trailing slash, e.g. https://app.replycleverly.com */
  APP_URL: string;
  /** Bearer secret the cron route requires — must match the dashboard's CRON_SECRET. */
  CRON_SECRET: string;
}

/** Nango connections re-mirrored per endpoint call. */
const BATCH_SIZE = 25;
/** Wall-clock budget for the whole loop; leftovers roll to the next run. */
const RUN_BUDGET_MS = 10 * 60_000;

/** Shape of /api/cron/refresh-channel-tokens's response. */
type RefreshBatch = {
  ok: boolean;
  /** Present on the first batch only. */
  appSecrets?: { updated: number; unchanged: number; missing: number; failed: number };
  connections: number;
  updated: number;
  failed: number;
  nextCursor: string | null;
  done: boolean;
};

/** Cron that re-mirrors only the 1-hour Google (YouTube) tokens. */
const YOUTUBE_CRON = "*/15 * * * *";

async function refreshChannelTokens(env: Env, channel?: string): Promise<void> {
  try {
    const deadline = Date.now() + RUN_BUDGET_MS;
    const totals = { batches: 0, connections: 0, updated: 0, failed: 0 };
    let cursor: string = "";

    do {
      const url = new URL(
        `${env.APP_URL.replace(/\/$/, "")}/api/cron/refresh-channel-tokens`,
      );
      url.searchParams.set("limit", String(BATCH_SIZE));
      if (channel) url.searchParams.set("channel", channel);
      if (cursor) url.searchParams.set("cursor", cursor);

      const response = await fetch(url.toString(), {
        method: "POST",
        headers: { Authorization: `Bearer ${env.CRON_SECRET}` },
      });
      if (!response.ok) {
        // Throw so the invocation is marked failed in observability; tokens not
        // yet re-mirrored are still valid for hours and the next run retries.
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
      if (batch.appSecrets) {
        // A missing/failed app secret means that channel's OAuth webhooks are
        // being REJECTED by the chat worker — worth an alert, not just a count.
        const { missing, failed } = batch.appSecrets;
        if (missing > 0 || failed > 0) {
          log.warn("platform_app_secret_sync_incomplete", { appSecrets: batch.appSecrets });
        } else {
          log.info("platform_app_secrets_synced", { appSecrets: batch.appSecrets });
        }
      }

      totals.batches += 1;
      totals.connections += batch.connections;
      totals.updated += batch.updated;
      totals.failed += batch.failed;

      cursor = batch.done ? "" : (batch.nextCursor ?? "");
    } while (cursor && Date.now() < deadline);

    if (cursor) {
      log.warn("token_refresh_hit_time_budget_work_remaining", {
        cursor,
        ...totals,
      });
    }
    if (totals.failed > 0) {
      log.warn("token_refresh_connections_failed", { totals });
    }
    log.info("token_refresh_complete", { totals });
  } catch (error) {
    log.error("refresh_channel_tokens_failed", { error });
    throw error;
  }
}

export default {
  async scheduled(
    controller: ScheduledController,
    env: Env,
    ctx: ExecutionContext,
  ): Promise<void> {
    // waitUntil keeps the batch loop alive after the handler returns.
    ctx.waitUntil(
      refreshChannelTokens(
        env,
        controller.cron === YOUTUBE_CRON ? "youtube" : undefined,
      ),
    );
  },
} satisfies ExportedHandler<Env>;
