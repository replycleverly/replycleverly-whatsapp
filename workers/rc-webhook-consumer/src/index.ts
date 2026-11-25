/**
 * Native Cloudflare Queues consumer for ReplyCleverly webhook deliveries.
 *
 * The Next.js app and the rc-widget-websocket worker publish one message per
 * (event, webhook) — see lib/integrations/dispatch.ts and
 * workers/rc-widget-websocket/utils/webhook-dispatch.ts. This Worker consumes
 * them: resolves the webhook's URL + Vault signing secret through the
 * webhook_delivery_context RPC (service role), signs the pre-serialized
 * payload (HMAC-SHA256 → X-RC-Signature), POSTs it, and records the result both
 * on the webhooks row (last_status / last_delivery_at) and in the
 * webhook_deliveries log (one row per webhook + event, updated per attempt).
 *
 * Contract with receivers (mirrored by lib/integrations/webhook-send.ts — keep
 * the two in sync):
 *   X-RC-Signature  hex HMAC-SHA256 of the raw body; retries sign identical bytes
 *   X-RC-Event      the event name
 *   X-RC-Event-Id   stable per event across retries and replays — the dedupe key
 *   X-RC-Attempt    1 for the first try, counting up on retries
 *   Freshness is `sentAt` in the signed body, fixed when the event happened.
 *
 * Retries are native queue semantics: failed deliveries msg.retry() with an
 * exponential delay (60s, 2m, 4m, 8m, 16m, 32m); wrangler.jsonc caps it at
 * max_retries = 6. The attempt that would be dropped instead ends the delivery
 * as `failed` in the log, where a person can replay it from the dashboard.
 *
 * Nothing here follows a redirect: a public host that 302s to an internal
 * address would otherwise walk straight past the URL check.
 */

import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { createLogger } from "./logger";
import { webhookUrlProblem } from "./url-safety";

const log = createLogger("webhook_consumer");

/** Mirrors WebhookDeliveryJob in lib/integrations/delivery.ts. */
type DeliveryJob = {
  webhookId: string;
  teamId: string | null;
  event: string;
  /** Null only for a message queued before event ids existed. */
  eventId: string | null;
  /** Pre-serialized JSON payload — signed as-is so retries sign identically. */
  body: string;
};

type DeliveryContext = {
  url: string;
  isActive: boolean;
  teamId: string;
  secret: string | null;
};

interface Env {
  SUPABASE_URL: string;
  SUPABASE_SERVICE_ROLE_KEY: string;
}

type LogStatus = "retrying" | "delivered" | "failed";

const BASE_DELAY_SECONDS = 60;
/** Must match max_retries in wrangler.jsonc: the first try plus 6 retries. */
const MAX_RETRIES = 6;
const MAX_ATTEMPTS = MAX_RETRIES + 1;
/** How long a receiver gets to answer before the attempt counts as failed. */
const REQUEST_TIMEOUT_MS = 10_000;
/** Delivery-log rows older than this are purged (see purgeOldDeliveries). */
const LOG_RETENTION_DAYS = 30;
/** One batch in this many also runs the purge — cheap, indexed, and enough. */
const PURGE_EVERY_N_BATCHES = 50;

/**
 * Service-role client. Session persistence/refresh are disabled — there is no
 * user session in a queue consumer, only the service-role key.
 */
function createSupabaseClient(env: Env): SupabaseClient {
  return createClient(env.SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

function parseJob(raw: unknown): DeliveryJob | null {
  try {
    const job = (
      typeof raw === "string" ? JSON.parse(raw) : raw
    ) as Partial<DeliveryJob>;
    if (
      typeof job.webhookId === "string" &&
      typeof job.event === "string" &&
      typeof job.body === "string"
    ) {
      return {
        webhookId: job.webhookId,
        teamId: typeof job.teamId === "string" ? job.teamId : null,
        event: job.event,
        eventId: typeof job.eventId === "string" ? job.eventId : null,
        body: job.body,
      };
    }
  } catch {
    /* malformed */
  }
  return null;
}

/** Webhook row + decrypted Vault secret, via the service-role-only RPC. */
async function getDeliveryContext(
  supabase: SupabaseClient,
  webhookId: string,
): Promise<DeliveryContext | null> {
  const { data, error } = await supabase.rpc("webhook_delivery_context", {
    p_webhook_id: webhookId,
  });
  if (error) {
    throw new Error(`webhook_delivery_context failed: ${error.message}`);
  }
  const ctx = data as DeliveryContext | null;
  return ctx && typeof ctx.url === "string" ? ctx : null;
}

async function recordDeliveryStatus(
  supabase: SupabaseClient,
  webhookId: string,
  status: number,
): Promise<void> {
  const { error } = await supabase
    .from("webhooks")
    .update({
      last_status: status,
      last_delivery_at: new Date().toISOString(),
    })
    .eq("id", webhookId);
  if (error) {
    log.error("record_delivery_status_failed", { webhookId, error: error.message });
  }
}

/**
 * Write this attempt to the delivery log. The body is kept only while the row is
 * not delivered (so a failure can be replayed) and the endpoint's response body
 * is never stored. A log failure is logged and swallowed — it must not turn a
 * good delivery into a retry.
 */
async function recordDeliveryLog(
  supabase: SupabaseClient,
  job: DeliveryJob,
  teamId: string,
  entry: {
    status: LogStatus;
    attempts: number;
    httpStatus: number | null;
    error: string | null;
  },
): Promise<void> {
  if (!job.eventId) return;
  const delivered = entry.status === "delivered";
  const now = new Date().toISOString();
  const { error } = await supabase.from("webhook_deliveries").upsert(
    {
      webhook_id: job.webhookId,
      team_id: teamId,
      event: job.event,
      event_id: job.eventId,
      status: entry.status,
      attempts: entry.attempts,
      last_http_status: entry.httpStatus,
      last_error: entry.error,
      body: delivered ? null : job.body,
      delivered_at: delivered ? now : null,
      updated_at: now,
    },
    { onConflict: "webhook_id,event_id" },
  );
  if (error) {
    log.error("record_delivery_log_failed", {
      webhookId: job.webhookId,
      eventId: job.eventId,
      error: error.message,
    });
  }
}

/** Opportunistic retention: no scheduler to forget to configure. */
async function purgeOldDeliveries(supabase: SupabaseClient): Promise<void> {
  const cutoff = new Date(
    Date.now() - LOG_RETENTION_DAYS * 24 * 60 * 60 * 1000,
  ).toISOString();
  const { error } = await supabase
    .from("webhook_deliveries")
    .delete()
    .lt("updated_at", cutoff);
  if (error) log.error("purge_deliveries_failed", { error: error.message });
}

async function hmacSha256Hex(secret: string, payload: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const signature = await crypto.subtle.sign(
    "HMAC",
    key,
    new TextEncoder().encode(payload),
  );
  return [...new Uint8Array(signature)]
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

async function handleMessage(
  message: Message<string>,
  supabase: SupabaseClient,
): Promise<void> {
  const job = parseJob(message.body);
  if (!job) {
    // Malformed message — nothing a retry can fix.
    log.warn("malformed_job_dropped", { status: "skipped" });
    message.ack();
    return;
  }

  let context: DeliveryContext | null;
  try {
    context = await getDeliveryContext(supabase, job.webhookId);
  } catch (error) {
    // Supabase hiccup — retry, the webhook may be deliverable next time.
    log.error("context_fetch_failed", { webhookId: job.webhookId, error: `${error}` });
    message.retry({
      delaySeconds: BASE_DELAY_SECONDS * 2 ** (message.attempts - 1),
    });
    return;
  }
  if (!context || !context.isActive) {
    // Webhook deleted or disabled — retrying is pointless, and there is no
    // customer-facing row to update (a deleted webhook took its log with it).
    log.warn("webhook_gone_or_disabled_skipped", {
      status: "skipped",
      webhookId: job.webhookId,
      webhookEvent: job.event,
      exists: context !== null,
    });
    message.ack();
    return;
  }
  const teamId = context.teamId;

  if (!context.secret) {
    // Nothing can be signed, so nothing is sent. Surface it to the customer
    // (it shows as a failed delivery) instead of vanishing.
    log.error("signing_secret_missing", {
      status: "error",
      webhookId: job.webhookId,
      teamId,
      webhookEvent: job.event,
    });
    await recordDeliveryLog(supabase, job, teamId, {
      status: "failed",
      attempts: message.attempts,
      httpStatus: null,
      error: "The signing secret is missing, so nothing was sent.",
    });
    message.ack();
    return;
  }

  const urlProblem = webhookUrlProblem(context.url);
  if (urlProblem) {
    log.error("webhook_url_not_allowed", {
      status: "error",
      webhookId: job.webhookId,
      teamId,
      webhookEvent: job.event,
      problem: urlProblem,
    });
    await recordDeliveryLog(supabase, job, teamId, {
      status: "failed",
      attempts: message.attempts,
      httpStatus: null,
      error: "The URL points at a private or reserved address.",
    });
    message.ack();
    return;
  }

  const signature = await hmacSha256Hex(context.secret, job.body);

  let status = 0;
  let failure: string | null = null;
  const startedAt = Date.now();
  try {
    const headers: Record<string, string> = {
      "Content-Type": "application/json",
      "X-RC-Signature": signature,
      "X-RC-Event": job.event,
      "X-RC-Attempt": String(message.attempts),
    };
    if (job.eventId) headers["X-RC-Event-Id"] = job.eventId;
    const res = await fetch(context.url, {
      method: "POST",
      headers,
      body: job.body,
      redirect: "manual",
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
    status = res.status;
  } catch (error) {
    status = 0;
    failure =
      error instanceof Error && error.name === "TimeoutError"
        ? "The endpoint did not answer in time."
        : "The endpoint could not be reached.";
  }

  await recordDeliveryStatus(supabase, job.webhookId, status);
  const delivered = status >= 200 && status < 300;
  const exhausted = !delivered && message.attempts >= MAX_ATTEMPTS;
  log.info("webhook_delivered", {
    webhookId: job.webhookId,
    teamId: job.teamId,
    webhookEvent: job.event,
    eventId: job.eventId,
    httpStatus: status,
    attempts: message.attempts,
    durationMs: Date.now() - startedAt,
    status: delivered ? "success" : "error",
    exhausted,
  });

  await recordDeliveryLog(supabase, job, teamId, {
    status: delivered ? "delivered" : exhausted ? "failed" : "retrying",
    attempts: message.attempts,
    httpStatus: status || null,
    error: delivered
      ? null
      : (failure ??
        (status >= 300 && status < 400
          ? `The endpoint answered ${status} (redirects are not followed).`
          : `The endpoint answered ${status}.`)),
  });

  if (delivered) {
    message.ack();
    return;
  }
  if (exhausted) {
    // Out of retries: the log row is now `failed` and replayable. Ack so the
    // queue does not also drop it on its own.
    log.error("webhook_delivery_exhausted", {
      status: "error",
      webhookId: job.webhookId,
      teamId,
      webhookEvent: job.event,
      eventId: job.eventId,
      httpStatus: status,
    });
    message.ack();
    return;
  }
  message.retry({
    delaySeconds: BASE_DELAY_SECONDS * 2 ** (message.attempts - 1),
  });
}

export default {
  async queue(batch: MessageBatch<string>, env: Env): Promise<void> {
    const supabase = createSupabaseClient(env);
    await Promise.all(
      batch.messages.map((message) => handleMessage(message, supabase)),
    );
    if (Math.random() < 1 / PURGE_EVERY_N_BATCHES) {
      await purgeOldDeliveries(supabase);
    }
  },
} satisfies ExportedHandler<Env, string>;
