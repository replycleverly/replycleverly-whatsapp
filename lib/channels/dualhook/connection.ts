import "server-only";

import { randomUUID } from "node:crypto";

import { and, eq } from "drizzle-orm";

import { auditMetadataForInsert } from "@/lib/audit/metadata";
import { getDb } from "@/lib/db";
import { channelConnections } from "@/lib/db/schema";
import {
  channelSecretName,
  createVaultSecret,
  deleteVaultSecretByName,
} from "@/lib/integrations/vault";

import { disconnectConnection, revealSecrets } from "./client";

/**
 * DB + Vault side of the Dualhook WhatsApp connection: create-or-upgrade a row
 * IN PLACE keyed on (teamId, 'whatsapp', phone_number_id), mirror the Cloud API
 * token into the SAME Vault secret the chat worker reads, and tear down on
 * disconnect. Upgrading in place (not inserting a duplicate) is what lets a
 * manual -> dualhook, or later dualhook -> meta_embedded, transition keep the
 * conversation history and routing for that number. See the Nango finalize
 * upsert in lib/channels/actions.ts, which this mirrors.
 */

const WHATSAPP = "whatsapp";

/** Vault holds the real values; the row keeps only `…last4`. */
function maskCredentials(credentials: Record<string, string>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(credentials)) {
    out[key] = `…${value.slice(-4)}`;
  }
  return out;
}

export type UpsertDualhookConnectionInput = {
  teamId: string;
  phoneNumberId: string;
  wabaId: string;
  /** Dualhook's connection id — stored as provisioning_ref. */
  provisioningRef: string;
  accessToken: string;
  graphVersion?: string | null;
  tokenExpiresAt?: Date | null;
  /** Per-team Webhook-Override tokens the worker verifies inbound with. */
  verifyToken: string;
  urlToken: string;
  displayName?: string | null;
  connectionMode?: string | null;
};

/**
 * Create or upgrade-in-place the WhatsApp connection for a Dualhook-onboarded
 * number. Writes the token bundle to Vault and the masked map + provisioning
 * columns to the row. Returns the row id.
 */
export async function upsertDualhookConnection(
  input: UpsertDualhookConnectionInput,
): Promise<string> {
  const db = getDb();

  const credentials: Record<string, string> = {
    accessToken: input.accessToken,
    phoneNumberId: input.phoneNumberId,
    verifyToken: input.verifyToken,
    urlToken: input.urlToken,
  };
  if (input.graphVersion) credentials.graphVersion = input.graphVersion;

  const [existing] = await db
    .select({ id: channelConnections.id })
    .from(channelConnections)
    .where(
      and(
        eq(channelConnections.teamId, input.teamId),
        eq(channelConnections.channel, WHATSAPP),
        eq(channelConnections.externalId, input.phoneNumberId),
      ),
    )
    .limit(1);

  const connectionId = existing?.id ?? randomUUID();
  const vaultName = channelSecretName(input.teamId, connectionId);

  // Vault secret is per-connection; recreate atomically enough (delete + create).
  await deleteVaultSecretByName(vaultName).catch(() => {});
  await createVaultSecret(
    vaultName,
    JSON.stringify(credentials),
    `Chat channel credentials for connection ${connectionId}`,
  );

  const shared = {
    isActive: true,
    authProvider: "dualhook" as const,
    wabaId: input.wabaId,
    provisioningRef: input.provisioningRef,
    tokenExpiresAt: input.tokenExpiresAt ?? null,
    credentials: maskCredentials(credentials),
    displayName: input.displayName || null,
  };

  if (existing) {
    await db
      .update(channelConnections)
      .set({ ...shared, updatedAt: new Date() })
      .where(eq(channelConnections.id, existing.id));
    return existing.id;
  }

  try {
    await db.insert(channelConnections).values({
      id: connectionId,
      teamId: input.teamId,
      channel: WHATSAPP,
      externalId: input.phoneNumberId,
      metadata: await auditMetadataForInsert(),
      ...shared,
    });
  } catch (e) {
    await deleteVaultSecretByName(vaultName).catch(() => {});
    throw e;
  }
  return connectionId;
}

/**
 * onboarding.completed handler core: reveal the token from Dualhook, then upsert.
 * Kept here so the lifecycle webhook route stays thin.
 */
export async function finalizeDualhookOnboarding(params: {
  teamId: string;
  provisioningRef: string;
  wabaId: string;
  phoneNumberId: string;
  verifyToken: string;
  urlToken: string;
  displayName?: string | null;
  connectionMode?: string | null;
}): Promise<string> {
  const secrets = await revealSecrets(params.provisioningRef);
  const phoneNumberId = params.phoneNumberId || secrets.phoneNumberId;
  if (!phoneNumberId) {
    throw new Error("Dualhook onboarding.completed: no phone_number_id available.");
  }
  return upsertDualhookConnection({
    teamId: params.teamId,
    phoneNumberId,
    wabaId: params.wabaId,
    provisioningRef: params.provisioningRef,
    accessToken: secrets.accessToken,
    graphVersion: secrets.graphVersion,
    verifyToken: params.verifyToken,
    urlToken: params.urlToken,
    displayName: params.displayName ?? null,
    connectionMode: params.connectionMode ?? null,
  });
}

/**
 * Refresh the Vault token for a dualhook connection from reveal-secrets. Used by
 * connection.mode_resolved / heartbeat events and the periodic refresh sweep.
 * Reads the row's existing Vault tokens to preserve verifyToken/urlToken.
 */
export async function refreshDualhookToken(row: {
  id: string;
  teamId: string;
  provisioningRef: string | null;
  externalId: string;
  wabaId: string | null;
}): Promise<void> {
  if (!row.provisioningRef) return;
  const secrets = await revealSecrets(row.provisioningRef);
  const { getVaultSecretByName } = await import("@/lib/integrations/vault");
  const vaultName = channelSecretName(row.teamId, row.id);
  let existing: Record<string, string> = {};
  const saved = await getVaultSecretByName(vaultName);
  if (saved) {
    try {
      const parsed: unknown = JSON.parse(saved);
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        existing = parsed as Record<string, string>;
      }
    } catch {
      existing = {};
    }
  }
  const credentials: Record<string, string> = {
    ...existing,
    accessToken: secrets.accessToken,
    phoneNumberId: secrets.phoneNumberId || row.externalId,
  };
  if (secrets.graphVersion) credentials.graphVersion = secrets.graphVersion;

  await deleteVaultSecretByName(vaultName).catch(() => {});
  await createVaultSecret(
    vaultName,
    JSON.stringify(credentials),
    `Chat channel credentials for connection ${row.id}`,
  );
  await getDb()
    .update(channelConnections)
    .set({ credentials: maskCredentials(credentials), updatedAt: new Date() })
    .where(eq(channelConnections.id, row.id));
}

/**
 * Release a Dualhook connection when the channel is disconnected: tell Dualhook
 * to drop the WABA subscription (best-effort). Row + Vault teardown stays with
 * the generic deleteChannelConnectionAction.
 */
export async function releaseDualhookConnection(
  provisioningRef: string | null,
): Promise<void> {
  if (!provisioningRef) return;
  await disconnectConnection(provisioningRef);
}
