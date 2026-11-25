"use server";

import crypto from "node:crypto";

import { and, eq, isNull, sql } from "drizzle-orm";
import { revalidatePath } from "next/cache";

import { assertPermissionSlug } from "@/lib/access/route-guard";
import {
  auditMetadataForInsert,
  auditMetadataPatch,
} from "@/lib/audit/metadata";
import { logAudit } from "@/lib/audit/log";
import { getDb } from "@/lib/db";
import {
  apiKeys,
  webhookDeliveries,
  webhooks,
} from "@/lib/db/integrations-schema";
import type { WebhookEvent } from "@/lib/db/integrations-schema";
import { resolveActiveContext } from "@/lib/dashboard/active-team";
import { getConnectionLimit } from "@/lib/integrations/limits";
import { requirePlanFeature } from "@/lib/plans/features";
import { enqueueWebhookDelivery } from "@/lib/integrations/dispatch";
import { sendSignedWebhook } from "@/lib/integrations/webhook-send";
import { webhookUrlErrorMessage } from "@/lib/integrations/external-api-validation";

import {
  createVaultSecret,
  deleteVaultSecretByName,
  getVaultSecretByName,
  webhookSecretName,
} from "./vault";

type Result<T = unknown> =
  | ({ ok: true } & T)
  | { ok: false; error: string };

/** Generated secrets are `whsec_` + 32 chars; never accept anything shorter. */
const WEBHOOK_SECRET_MIN_LENGTH = 32;

async function orgGuard(): Promise<
  { orgId: string; agentId: string | null; teamId: string } | null
> {
  const ctx = await resolveActiveContext();
  if (!ctx?.orgId) return null;
  return { orgId: ctx.orgId, agentId: ctx.agentId ?? null, teamId: ctx.teamId };
}

const sha256 = (s: string) =>
  crypto.createHash("sha256").update(s).digest("hex");

/* ───────────────────────── API keys ───────────────────────── */

/**
 * Create an API key. Returns the plaintext ONCE — it is never stored. Keys are
 * team-scoped. The number of ACTIVE keys a team may hold is capped by the org's
 * data-driven quota (connection_config.api_keys, default 1): revoke a key
 * before generating another once the cap is hit.
 */
export async function createApiKeyAction(
  name: string,
  scope: "read" | "write" = "read",
): Promise<Result<{ key: string }>> {
  await assertPermissionSlug("settings.manage");
  const g = await orgGuard();
  if (!g) return { ok: false, error: "No active business." };
  const planLocked = await requirePlanFeature(g.orgId, "apiIntegrations");
  if (planLocked) return { ok: false, error: planLocked.error };

  // Cap active keys by the org's quota, counted for THIS team (non-revoked).
  const keyLimit = await getConnectionLimit(g.orgId, "api_keys");
  const [{ current: activeKeys }] = await getDb()
    .select({ current: sql<number>`count(*)::int` })
    .from(apiKeys)
    .where(and(eq(apiKeys.teamId, g.teamId), isNull(apiKeys.revokedAt)));
  if (activeKeys >= keyLimit) {
    return {
      ok: false,
      error:
        keyLimit === 1
          ? "An active API key already exists. Revoke it first to generate a new one."
          : `You've reached the limit of ${keyLimit} active API keys. Revoke one to generate another.`,
    };
  }

  const clean = name.trim() || "API key";
  const random = crypto.randomBytes(24).toString("base64url");
  const key = `rc_live_${random}`;
  try {
    await getDb().insert(apiKeys).values({
      orgId: g.orgId,
      teamId: g.teamId,
      name: clean,
      prefix: key.slice(0, 12),
      lastFour: key.slice(-4),
      keyHash: sha256(key),
      scope,
      createdBy: g.agentId,
      metadata: await auditMetadataForInsert(),
    });
    await logAudit({
      teamId: g.teamId,
      orgId: g.orgId,
      actorId: g.agentId,
      action: "apikey.created",
      label: "API key created",
      category: "API Keys",
      detail: `${clean} (${key.slice(0, 12)}…, ${scope})`,
    });
    revalidatePath("/dashboard/settings/api");
    return { ok: true, key };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Failed." };
  }
}

export async function revokeApiKeyAction(id: string): Promise<Result> {
  await assertPermissionSlug("settings.manage");
  const g = await orgGuard();
  if (!g) return { ok: false, error: "No active business." };
  try {
    const [revoked] = await getDb()
      .update(apiKeys)
      .set({
        revokedAt: new Date(),
        metadata: await auditMetadataPatch(apiKeys.metadata, "revoked"),
      })
      .where(and(eq(apiKeys.id, id), eq(apiKeys.teamId, g.teamId)))
      .returning({ name: apiKeys.name, prefix: apiKeys.prefix });
    await logAudit({
      teamId: g.teamId,
      orgId: g.orgId,
      actorId: g.agentId,
      action: "apikey.revoked",
      label: "API key revoked",
      category: "API Keys",
      detail: revoked ? `${revoked.name} (${revoked.prefix}…)` : id,
    });
    revalidatePath("/dashboard/settings/api");
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Failed." };
  }
}

/* ───────────────────────── Webhooks ───────────────────────── */

export async function createWebhookAction(
  url: string,
  events: string[],
): Promise<Result<{ secret: string }>> {
  await assertPermissionSlug("settings.manage");
  const g = await orgGuard();
  if (!g) return { ok: false, error: "No active business." };
  const planLocked = await requirePlanFeature(g.orgId, "webhooks");
  if (planLocked) return { ok: false, error: planLocked.error };
  let parsed: URL;
  try {
    parsed = new URL(url.trim());
  } catch {
    return { ok: false, error: "Enter a valid https:// URL." };
  }
  if (parsed.protocol !== "https:") {
    return { ok: false, error: "Webhook URLs must use https://." };
  }
  // Our servers call this address, so refuse private/internal ones here AND
  // again at send time (a hostname can be repointed after it was saved).
  const urlError = webhookUrlErrorMessage(parsed.toString());
  if (urlError) return { ok: false, error: urlError };
  if (events.length === 0) {
    return { ok: false, error: "Select at least one event." };
  }
  // Cap the number of endpoints by the org's data-driven quota (per team).
  const hookLimit = await getConnectionLimit(g.orgId, "webhooks");
  const [{ current: hookCount }] = await getDb()
    .select({ current: sql<number>`count(*)::int` })
    .from(webhooks)
    .where(eq(webhooks.teamId, g.teamId));
  if (hookCount >= hookLimit) {
    return {
      ok: false,
      error: `You've reached the limit of ${hookLimit} webhook${
        hookLimit === 1 ? "" : "s"
      }. Delete one to add another.`,
    };
  }
  // Per-endpoint signing secret, kept in Supabase Vault under
  // `webhook_<team_id>_<webhook_id>`. The row id is generated here so the
  // vault name is known before insert; only the last four chars are stored
  // on the row (display).
  const webhookId = crypto.randomUUID();
  const vaultName = webhookSecretName(g.teamId, webhookId);
  const secret = `whsec_${crypto.randomBytes(24).toString("base64url")}`;
  if (secret.length < WEBHOOK_SECRET_MIN_LENGTH) {
    return { ok: false, error: "Generated secret is too short." };
  }
  try {
    await createVaultSecret(
      vaultName,
      secret,
      `Webhook HMAC signing secret for webhook ${webhookId}`,
    );
    await getDb().insert(webhooks).values({
      id: webhookId,
      orgId: g.orgId,
      teamId: g.teamId,
      url: parsed.toString(),
      secret: secret.slice(-4),
      events: events.join(","),
      createdBy: g.agentId,
      metadata: await auditMetadataForInsert(),
    });
    await logAudit({
      teamId: g.teamId,
      orgId: g.orgId,
      actorId: g.agentId,
      action: "webhook.created",
      label: "Webhook created",
      category: "Integrations",
      detail: `${parsed.toString()} (${events.join(", ")})`,
    });
    revalidatePath("/dashboard/settings/api");
    return { ok: true, secret };
  } catch (e) {
    // Don't leave an orphaned vault secret behind if the insert failed.
    await deleteVaultSecretByName(vaultName).catch(() => {});
    return { ok: false, error: e instanceof Error ? e.message : "Failed." };
  }
}

/**
 * Replace a webhook's signing secret with a freshly generated one. The old
 * secret stops validating immediately; the new value is returned ONCE for the
 * customer to copy (only its last four chars stay stored on the row).
 */
export async function rotateWebhookSecretAction(
  id: string,
): Promise<Result<{ secret: string }>> {
  await assertPermissionSlug("settings.manage");
  const g = await orgGuard();
  if (!g) return { ok: false, error: "No active business." };
  const planLocked = await requirePlanFeature(g.orgId, "webhooks");
  if (planLocked) return { ok: false, error: planLocked.error };

  const db = getDb();
  const [hook] = await db
    .select({ id: webhooks.id, url: webhooks.url })
    .from(webhooks)
    .where(and(eq(webhooks.id, id), eq(webhooks.teamId, g.teamId)))
    .limit(1);
  if (!hook) return { ok: false, error: "Webhook not found." };

  const vaultName = webhookSecretName(g.teamId, id);
  const secret = `whsec_${crypto.randomBytes(24).toString("base64url")}`;
  if (secret.length < WEBHOOK_SECRET_MIN_LENGTH) {
    return { ok: false, error: "Generated secret is too short." };
  }
  try {
    // Vault has no update — replace under the same name so delivery keeps
    // resolving `webhook_<team>_<id>`.
    await deleteVaultSecretByName(vaultName).catch(() => {});
    await createVaultSecret(
      vaultName,
      secret,
      `Webhook HMAC signing secret for webhook ${id}`,
    );
    await db
      .update(webhooks)
      .set({ secret: secret.slice(-4) })
      .where(and(eq(webhooks.id, id), eq(webhooks.teamId, g.teamId)));
    await logAudit({
      teamId: g.teamId,
      orgId: g.orgId,
      actorId: g.agentId,
      action: "webhook.secret_rotated",
      label: "Webhook secret rotated",
      category: "Integrations",
      detail: hook.url,
    });
    revalidatePath("/dashboard/settings/api");
    return { ok: true, secret };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Failed." };
  }
}

export async function toggleWebhookAction(
  id: string,
  active: boolean,
): Promise<Result> {
  await assertPermissionSlug("settings.manage");
  const g = await orgGuard();
  if (!g) return { ok: false, error: "No active business." };
  if (active) {
    const planLocked = await requirePlanFeature(g.orgId, "webhooks");
    if (planLocked) return { ok: false, error: planLocked.error };
  }
  try {
    await getDb()
      .update(webhooks)
      .set({
        isActive: active,
        updatedAt: new Date(),
        metadata: await auditMetadataPatch(webhooks.metadata, "updated"),
      })
      .where(and(eq(webhooks.id, id), eq(webhooks.teamId, g.teamId)));
    await logAudit({
      teamId: g.teamId,
      orgId: g.orgId,
      actorId: g.agentId,
      action: "webhook.toggled",
      label: active ? "Webhook enabled" : "Webhook disabled",
      category: "Integrations",
      detail: id,
    });
    revalidatePath("/dashboard/settings/api");
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Failed." };
  }
}

export async function deleteWebhookAction(id: string): Promise<Result> {
  await assertPermissionSlug("settings.manage");
  const g = await orgGuard();
  if (!g) return { ok: false, error: "No active business." };
  try {
    const [deleted] = await getDb()
      .delete(webhooks)
      .where(and(eq(webhooks.id, id), eq(webhooks.teamId, g.teamId)))
      .returning({ id: webhooks.id, url: webhooks.url });
    if (deleted) {
      await deleteVaultSecretByName(webhookSecretName(g.teamId, deleted.id));
    }

    await logAudit({
      teamId: g.teamId,
      orgId: g.orgId,
      actorId: g.agentId,
      action: "webhook.deleted",
      label: "Webhook deleted",
      category: "Integrations",
      detail: deleted?.url ?? id,
    });
    revalidatePath("/dashboard/settings/api");
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Failed." };
  }
}

/** Send a signed test payload to a webhook and record the response status. */
export async function testWebhookAction(id: string): Promise<Result> {
  await assertPermissionSlug("settings.manage");
  const g = await orgGuard();
  if (!g) return { ok: false, error: "No active business." };
  const planLocked = await requirePlanFeature(g.orgId, "webhooks");
  if (planLocked) return { ok: false, error: planLocked.error };
  try {
    const db = getDb();
    const [hook] = await db
      .select()
      .from(webhooks)
      .where(and(eq(webhooks.id, id), eq(webhooks.teamId, g.teamId)))
      .limit(1);
    if (!hook) return { ok: false, error: "Webhook not found." };

    const secret = await getVaultSecretByName(
      webhookSecretName(g.teamId, hook.id),
    );
    if (!secret) {
      return { ok: false, error: "Signing secret not found in vault." };
    }

    const urlError = webhookUrlErrorMessage(hook.url);
    if (urlError) return { ok: false, error: urlError };

    const eventId = crypto.randomUUID();
    const body = JSON.stringify({
      id: eventId,
      event: "test.ping",
      teamId: null,
      data: { message: "Hello from ReplyCleverly" },
      sentAt: new Date().toISOString(),
    });
    const { status } = await sendSignedWebhook({
      url: hook.url,
      secret,
      body,
      event: "test.ping",
      eventId,
      attempt: 1,
    });
    await db
      .update(webhooks)
      .set({ lastStatus: status, lastDeliveryAt: new Date() })
      .where(eq(webhooks.id, id));
    revalidatePath("/dashboard/settings/api");
    return status >= 200 && status < 300
      ? { ok: true }
      : { ok: false, error: `Endpoint returned ${status || "no response"}.` };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Failed." };
  }
}

/**
 * Send a failed delivery again, byte-for-byte: same body, same event id, so the
 * receiver's de-duplication still applies. Goes back through the queue (with its
 * retries) and the log row flips to "retrying" until the consumer reports back.
 */
export async function replayWebhookDeliveryAction(
  deliveryId: string,
): Promise<Result> {
  await assertPermissionSlug("settings.manage");
  const g = await orgGuard();
  if (!g) return { ok: false, error: "No active business." };
  const planLocked = await requirePlanFeature(g.orgId, "webhooks");
  if (planLocked) return { ok: false, error: planLocked.error };
  try {
    const db = getDb();
    const [row] = await db
      .select({
        id: webhookDeliveries.id,
        webhookId: webhookDeliveries.webhookId,
        event: webhookDeliveries.event,
        eventId: webhookDeliveries.eventId,
        status: webhookDeliveries.status,
        body: webhookDeliveries.body,
        isActive: webhooks.isActive,
      })
      .from(webhookDeliveries)
      .innerJoin(webhooks, eq(webhooks.id, webhookDeliveries.webhookId))
      .where(
        and(
          eq(webhookDeliveries.id, deliveryId),
          eq(webhookDeliveries.teamId, g.teamId),
        ),
      )
      .limit(1);
    if (!row) return { ok: false, error: "Delivery not found." };
    if (row.status === "delivered" || !row.body) {
      return { ok: false, error: "This delivery already went through." };
    }
    if (row.status === "retrying") {
      return { ok: false, error: "This delivery is already being retried." };
    }
    if (!row.isActive) {
      return { ok: false, error: "Enable the webhook before replaying." };
    }

    await db
      .update(webhookDeliveries)
      .set({ status: "retrying", updatedAt: new Date() })
      .where(eq(webhookDeliveries.id, row.id));
    await enqueueWebhookDelivery({
      webhookId: row.webhookId,
      teamId: g.teamId,
      event: row.event as WebhookEvent,
      eventId: row.eventId,
      body: row.body,
    });

    await logAudit({
      teamId: g.teamId,
      orgId: g.orgId,
      actorId: g.agentId,
      action: "webhook.delivery_replayed",
      label: "Webhook delivery replayed",
      category: "Integrations",
      detail: `${row.event} (${row.eventId})`,
    });
    revalidatePath("/dashboard/settings/api");
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Failed." };
  }
}

// External API connections and operations: see ./external-api-actions.ts.
