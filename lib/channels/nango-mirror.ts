import "server-only";

import { eq, sql } from "drizzle-orm";

import { getDb } from "@/lib/db";
import { channelConnections } from "@/lib/db/schema";
import {
  channelSecretName,
  createVaultSecret,
  deleteVaultSecretByName,
} from "@/lib/integrations/vault";

import { getNangoConnectionToken } from "./nango";
import {
  activateOAuthTarget,
  deriveOAuthChannelCredentials,
} from "./oauth-targets";

/**
 * Shared "mirror the Nango token into Vault" logic, used by both the finalize
 * server action (lib/channels/actions.ts) and the refresh webhook
 * (app/api/nango/webhook/route.ts). Keeping it here avoids duplicating the
 * fetch-token → derive → write-Vault path and keeps the two entry points in
 * lockstep.
 */

export type DerivedNangoCredentials = {
  /** Team id Nango recorded for the connection, when present. */
  teamId: string | null;
  /** Routing key for the channel (page / IG account id / TikTok open_id). */
  externalId: string;
  /** Vault credential map the chat worker reads (e.g. { pageAccessToken }, { accessToken, businessId }). */
  credentials: Record<string, string>;
};

/**
 * Fetch a fresh provider token from Nango and derive the channel credentials
 * for a specific target. Returns null when the connection is gone or the target
 * is no longer accessible (e.g. access revoked).
 */
export async function deriveNangoChannelCredentials(
  channel: string,
  providerConfigKey: string,
  nangoConnectionId: string,
  externalId: string,
): Promise<DerivedNangoCredentials | null> {
  const token = await getNangoConnectionToken(providerConfigKey, nangoConnectionId);
  if (!token) return null;
  const derived = await deriveOAuthChannelCredentials(channel, token, externalId);
  if (!derived) return null;
  return {
    teamId: token.teamId,
    externalId: derived.externalId,
    credentials: derived.credentials,
  };
}

/**
 * Turn on webhook delivery for a Nango target (Meta: subscribe our app to the
 * Page). Returns false when the connection is gone; throws when the provider
 * refuses.
 */
export async function activateNangoChannelTarget(
  channel: string,
  providerConfigKey: string,
  nangoConnectionId: string,
  externalId: string,
): Promise<boolean> {
  const token = await getNangoConnectionToken(providerConfigKey, nangoConnectionId);
  if (!token) return false;
  await activateOAuthTarget(channel, token, externalId);
  return true;
}

/** Same masking scheme the connection actions use: values reduced to `…last4`. */
export function maskChannelCredentials(
  credentials: Record<string, string>,
): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(credentials)) {
    out[key] = `…${value.slice(-4)}`;
  }
  return out;
}

/** Replace a connection's Vault secret in place (per-row, atomic enough). */
export async function replaceChannelVaultSecret(
  teamId: string,
  connectionId: string,
  credentials: Record<string, string>,
): Promise<void> {
  const name = channelSecretName(teamId, connectionId);
  await deleteVaultSecretByName(name);
  await createVaultSecret(
    name,
    JSON.stringify(credentials),
    `Chat channel credentials for connection ${connectionId}`,
  );
}

/**
 * Key under `channel_connections.metadata` holding the last Nango auth failure.
 * Kept in the existing jsonb column rather than a new column so this needs no
 * migration — it is display/diagnostic state, never used for routing.
 */
export const NANGO_AUTH_ERROR_KEY = "nangoAuthError";

export type NangoAuthErrorInfo = {
  /** Nango's error slug, e.g. "refresh_token_external_error". */
  type: string | null;
  /** Human-readable description from Nango, when it sends one. */
  description: string | null;
  /** Nango operation that failed — "refresh" for an expired/revoked grant. */
  operation: string | null;
  /** ISO timestamp of when we recorded the failure. */
  at: string;
};

/** Read the stored failure off a row's metadata, tolerating legacy shapes. */
export function readNangoAuthError(metadata: unknown): NangoAuthErrorInfo | null {
  if (!metadata || typeof metadata !== "object" || Array.isArray(metadata)) {
    return null;
  }
  const raw = (metadata as Record<string, unknown>)[NANGO_AUTH_ERROR_KEY];
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const entry = raw as Record<string, unknown>;
  const at = typeof entry.at === "string" ? entry.at : null;
  if (!at) return null;
  return {
    type: typeof entry.type === "string" ? entry.type : null,
    description:
      typeof entry.description === "string" ? entry.description : null,
    operation: typeof entry.operation === "string" ? entry.operation : null,
    at,
  };
}

/**
 * Flag every row bound to a Nango connection as having failed re-authorization.
 *
 * Nango only emits an auth webhook when a refresh FAILS (successful refreshes
 * are silent), so this is the single signal that a customer's Meta grant died —
 * revoked access, changed password, expired long-lived token. Without it the
 * channel just goes quiet: Vault still holds a token, it simply no longer works.
 *
 * Deliberately does NOT deactivate the row. `is_active` is the customer's own
 * on/off switch and the chat worker routes on it; flipping it here would look
 * like the platform silently deleted their integration. Reconnecting through
 * the OAuth dialog clears the flag via `remirrorNangoConnection`.
 */
export async function markNangoConnectionAuthFailed(
  nangoConnectionId: string,
  failure: Omit<NangoAuthErrorInfo, "at">,
): Promise<{ matched: number }> {
  const db = getDb();
  const patch = {
    [NANGO_AUTH_ERROR_KEY]: { ...failure, at: new Date().toISOString() },
  };
  const rows = await db
    .update(channelConnections)
    .set({
      metadata: sql`coalesce(${channelConnections.metadata}, '{}'::jsonb) || ${JSON.stringify(patch)}::jsonb`,
      updatedAt: new Date(),
    })
    .where(eq(channelConnections.nangoConnectionId, nangoConnectionId))
    .returning({ id: channelConnections.id });
  return { matched: rows.length };
}

export type RemirrorResult = {
  /** Rows found for the connection. */
  matched: number;
  /** Rows whose Vault token was refreshed. */
  updated: number;
};

/**
 * Re-derive and re-write the Vault token for every channel_connections row
 * bound to a Nango connection. One Meta login can back several pages, so a
 * single refresh event may touch multiple rows; a target that's no longer
 * accessible is skipped (left as-is) rather than failing the batch. Called from
 * the refresh webhook so a rotated token reaches Vault with no user action.
 */
export async function remirrorNangoConnection(
  nangoConnectionId: string,
): Promise<RemirrorResult> {
  const db = getDb();
  const rows = await db
    .select({
      id: channelConnections.id,
      teamId: channelConnections.teamId,
      channel: channelConnections.channel,
      externalId: channelConnections.externalId,
      providerConfigKey: channelConnections.nangoProviderConfigKey,
    })
    .from(channelConnections)
    .where(eq(channelConnections.nangoConnectionId, nangoConnectionId));

  let updated = 0;
  for (const row of rows) {
    if (!row.providerConfigKey) continue;
    const derived = await deriveNangoChannelCredentials(
      row.channel,
      row.providerConfigKey,
      nangoConnectionId,
      row.externalId,
    ).catch(() => null);
    if (!derived) continue;
    await replaceChannelVaultSecret(row.teamId, row.id, derived.credentials);
    await db
      .update(channelConnections)
      .set({
        credentials: maskChannelCredentials(derived.credentials),
        // A working token clears any recorded auth failure — this is the path a
        // reconnect takes, so the warning disappears the moment it is fixed.
        metadata: sql`coalesce(${channelConnections.metadata}, '{}'::jsonb) - ${NANGO_AUTH_ERROR_KEY}::text`,
        updatedAt: new Date(),
      })
      .where(eq(channelConnections.id, row.id));
    updated += 1;
  }
  return { matched: rows.length, updated };
}
