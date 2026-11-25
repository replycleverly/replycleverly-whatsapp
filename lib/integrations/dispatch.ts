import "server-only";

import { randomUUID } from "node:crypto";

import { and, eq, like } from "drizzle-orm";

import { getDb, isDbConfigured } from "@/lib/db";
import { webhooks } from "@/lib/db/integrations-schema";
import { teams } from "@/lib/db/schema";
import type { WebhookEvent } from "@/lib/db/integrations-schema";

import { requirePlanFeature } from "@/lib/plans/features";

import { isQueueConfigured, publishQueueMessage } from "./cf-queue";
import { attemptWebhookDelivery, type WebhookDeliveryJob } from "./delivery";

/**
 * Deliver an event to every active webhook owned by `teamId` and subscribed to
 * it. Webhooks are team-scoped, so an event only reaches the team it happened
 * in. Fire-and-forget: failures are swallowed so callers in request paths never
 * block or throw. Call from lead/ticket/review/etc. creation.
 *
 * Deliveries go through Cloudflare Queues (one message per webhook, consumed
 * natively by the workers/rc-webhook-consumer Worker with up to 6
 * exponential-backoff retries). When the queue env is not configured yet,
 * falls back to a single direct attempt.
 */
export async function dispatchWebhookEventByTeam(
  teamId: string,
  event: WebhookEvent,
  data: unknown,
): Promise<void> {
  if (!isDbConfigured() || !teamId) return;
  try {
    const db = getDb();
    const hooks = await db
      .select({ id: webhooks.id, events: webhooks.events })
      .from(webhooks)
      .where(
        and(
          eq(webhooks.teamId, teamId),
          eq(webhooks.isActive, true),
          like(webhooks.events, `%${event}%`),
        ),
      );
    if (hooks.length === 0) return;

    // Plan gate: webhooks are a Scale+ feature, so a downgraded org's existing
    // endpoints go quiet. Resolved only once a subscriber exists (the common
    // no-webhook path stays one query) and fails open on a lookup error.
    const [team] = await db
      .select({ orgId: teams.orgId })
      .from(teams)
      .where(eq(teams.id, teamId))
      .limit(1);
    if (team && (await requirePlanFeature(team.orgId, "webhooks"))) return;

    // Everything a consumer needs lives in the signed body: a stable event id
    // (receivers de-duplicate on it — delivery is at-least-once), the event
    // name, owning team, payload, and the send timestamp. Serialized once so
    // every retry signs the same bytes. The id is minted per event, so every
    // endpoint of the team sees the same one.
    const eventId = randomUUID();
    const body = JSON.stringify({
      id: eventId,
      event,
      teamId,
      data,
      sentAt: new Date().toISOString(),
    });

    const jobs: WebhookDeliveryJob[] = hooks
      // Double-check the event is actually in the (comma) list.
      .filter((hook) => hook.events.split(",").includes(event))
      .map((hook) => ({ webhookId: hook.id, teamId, event, eventId, body }));
    await Promise.all(jobs.map((job) => enqueueWebhookDelivery(job)));
  } catch {
    /* never throw from dispatch */
  }
}

/**
 * Hand one delivery to the queue (the consumer retries with backoff). When the
 * queue is not configured, or is unreachable, make a single direct attempt so
 * the event is not lost. Shared by dispatch and the dashboard's replay action.
 * Never throws.
 */
export async function enqueueWebhookDelivery(
  job: WebhookDeliveryJob,
): Promise<void> {
  try {
    if (isQueueConfigured()) {
      const queued = await publishQueueMessage(job).catch(() => false);
      if (queued) return;
    }
    await attemptWebhookDelivery(job);
  } catch {
    /* never throw from dispatch */
  }
}
