import "server-only";

import { and, eq, sql } from "drizzle-orm";

import { getDb } from "@/lib/db";
import { webhookDeliveries, webhooks } from "@/lib/db/integrations-schema";
import type { WebhookEvent } from "@/lib/db/integrations-schema";

import { sendSignedWebhook } from "./webhook-send";
import { getVaultSecretByName, webhookSecretName } from "./vault";

/**
 * One delivery = one queue message. `body` is pre-serialized at dispatch time
 * so the signed payload (and `sentAt`) stays identical across retries.
 * `eventId` is minted once per event: it is the `id` in the body, the
 * X-RC-Event-Id header and the key of the webhook_deliveries row.
 */
export type WebhookDeliveryJob = {
  webhookId: string;
  teamId: string;
  event: WebhookEvent;
  eventId: string;
  body: string;
};

export type DeliveryResult = {
  /** HTTP status from the endpoint; 0 = network failure / no response. */
  status: number;
  delivered: boolean;
  /** True when the webhook row is gone/disabled — retrying is pointless. */
  gone: boolean;
};

/** Why a delivery was marked failed without the endpoint ever answering. */
const ERROR_TEXT = {
  signing_secret_missing: "The signing secret is missing, so nothing was sent.",
  url_not_allowed: "The URL points at a private or reserved address.",
  timeout: "The endpoint did not answer in time.",
  network: "The endpoint could not be reached.",
} as const;

/**
 * Record one attempt in webhook_deliveries (insert on first sight, update after).
 * `final` marks an attempt no retry will follow — this path has no queue, so a
 * non-2xx is terminal. The body is kept only while undelivered so it can be
 * replayed. Never throws: logging must not turn a delivery into a failure.
 */
export async function recordDeliveryAttempt(
  job: WebhookDeliveryJob,
  outcome: {
    status: "delivered" | "retrying" | "failed";
    httpStatus: number | null;
    error: string | null;
  },
): Promise<void> {
  try {
    const delivered = outcome.status === "delivered";
    const now = new Date();
    await getDb()
      .insert(webhookDeliveries)
      .values({
        webhookId: job.webhookId,
        teamId: job.teamId,
        event: job.event,
        eventId: job.eventId,
        status: outcome.status,
        attempts: 1,
        lastHttpStatus: outcome.httpStatus,
        lastError: outcome.error,
        body: delivered ? null : job.body,
        deliveredAt: delivered ? now : null,
      })
      .onConflictDoUpdate({
        target: [webhookDeliveries.webhookId, webhookDeliveries.eventId],
        set: {
          status: outcome.status,
          attempts: sql`${webhookDeliveries.attempts} + 1`,
          lastHttpStatus: outcome.httpStatus,
          lastError: outcome.error,
          body: delivered ? null : job.body,
          deliveredAt: delivered ? now : null,
          updatedAt: now,
        },
      });
  } catch (error) {
    console.error("[webhooks] could not record delivery attempt", error);
  }
}

/**
 * Sign and POST one webhook delivery directly (no queue, so no retries),
 * recording last_status/last_delivery_at and the delivery-log row.
 * Never throws: failures come back as { delivered: false }.
 */
export async function attemptWebhookDelivery(
  job: WebhookDeliveryJob,
): Promise<DeliveryResult> {
  try {
    const db = getDb();
    const [hook] = await db
      .select({ url: webhooks.url, isActive: webhooks.isActive })
      .from(webhooks)
      .where(
        and(eq(webhooks.id, job.webhookId), eq(webhooks.teamId, job.teamId)),
      )
      .limit(1);
    if (!hook || !hook.isActive) {
      return { status: 0, delivered: false, gone: true };
    }

    const secret = await getVaultSecretByName(
      webhookSecretName(job.teamId, job.webhookId),
    );
    if (!secret) {
      console.error(
        `[webhooks] no vault secret for webhook ${job.webhookId} — skipping delivery`,
      );
      await recordDeliveryAttempt(job, {
        status: "failed",
        httpStatus: null,
        error: ERROR_TEXT.signing_secret_missing,
      });
      return { status: 0, delivered: false, gone: true };
    }

    const { status, error } = await sendSignedWebhook({
      url: hook.url,
      secret,
      body: job.body,
      event: job.event,
      eventId: job.eventId,
      attempt: 1,
    });

    await db
      .update(webhooks)
      .set({ lastStatus: status, lastDeliveryAt: new Date() })
      .where(eq(webhooks.id, job.webhookId));

    const delivered = status >= 200 && status < 300;
    await recordDeliveryAttempt(job, {
      status: delivered ? "delivered" : "failed",
      httpStatus: status || null,
      error: delivered
        ? null
        : error
          ? ERROR_TEXT[error]
          : `The endpoint answered ${status}.`,
    });

    return { status, delivered, gone: false };
  } catch (error) {
    console.error("[webhooks] delivery attempt failed", error);
    return { status: 0, delivered: false, gone: false };
  }
}
