import "server-only";

import { eq } from "drizzle-orm";

import { getDb, isDbConfigured } from "@/lib/db";
import { channelConnections, reviewSources } from "@/lib/db/schema";
import { resolveActiveContext } from "@/lib/dashboard/active-team";
import { loadTeamSmtpSettings } from "@/lib/email/config";
import {
  readNangoAuthError,
  type NangoAuthErrorInfo,
} from "@/lib/channels/nango-mirror";

/** review_source_enum values, as stored in the database. */
export type ReviewSourceKey =
  | "GOOGLE"
  | "YELP"
  | "TRIPADVISOR"
  | "TRUSTPILOT"
  | "FACEBOOK"
  | "BOOKING"
  | "AIRBNB"
  | "CUSTOM"
  | "OTHER";

export type ChannelConnectionStatus = {
  id: string;
  externalId: string;
  displayName: string | null;
  isActive: boolean;
  /** channel_connections.auth_provider — e.g. a Telegram Business account vs a pasted own bot. */
  authProvider: string;
  /** channel_connections.provider — WhatsApp transport (meta_cloud, getgabs…); null for other channels. */
  provider: string | null;
  /**
   * Set while onboarding is started but not finished (a GetGabs account that
   * hasn't completed Meta's signup). The row is inactive, but it is neither
   * "connected" nor "not connected" — the customer can resume.
   */
  setupState: "awaiting_waba" | null;
  /** Display-only masked credential map (`{ accessToken: "…abcd" }`). */
  credentialsMasked: Record<string, string>;
  /**
   * Last recorded OAuth failure for a Nango-backed connection, when the grant
   * has died (revoked access, expired token). Null for healthy and manual
   * connections. Reconnecting clears it.
   */
  authError: NangoAuthErrorInfo | null;
};

/** GetGabs self-serve records its progress at metadata.getgabs.state. */
function readSetupState(
  isActive: boolean,
  metadata: unknown,
): ChannelConnectionStatus["setupState"] {
  if (isActive || !metadata || typeof metadata !== "object") return null;
  const getgabs = (metadata as Record<string, unknown>).getgabs;
  if (!getgabs || typeof getgabs !== "object") return null;
  return (getgabs as Record<string, unknown>).state === "awaiting_waba"
    ? "awaiting_waba"
    : null;
}

export type IntegrationsStatus = {
  teamId: string | null;
  /** Map of review source key -> connected. Absent keys are not connected. */
  reviewSources: Partial<Record<ReviewSourceKey, boolean>>;
  /** Whether per-business SMTP is configured (enabled + host + fromEmail). */
  smtpConfigured: boolean;
  /** Chat channel connections for the active team, keyed by channel. */
  channels: Partial<Record<string, ChannelConnectionStatus>>;
};

/**
 * Re-mask credential values for display. New rows already store `…last4`
 * masks, but legacy rows may still hold plaintext tokens — never let those
 * reach the client.
 */
function maskStoredCredentials(value: unknown): Record<string, string> {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  const out: Record<string, string> = {};
  for (const [key, raw] of Object.entries(value as Record<string, unknown>)) {
    if (typeof raw !== "string" || !raw) continue;
    out[key] = raw.startsWith("…") ? raw : `…${raw.slice(-4)}`;
  }
  return out;
}

/**
 * Reads the live connection status of review sources for the active team.
 * Read-only: reflects existing `review_sources` rows, never writes.
 */
export async function getIntegrationsStatus(): Promise<IntegrationsStatus> {
  const empty: IntegrationsStatus = {
    teamId: null,
    reviewSources: {},
    smtpConfigured: false,
    channels: {},
  };

  if (!isDbConfigured()) {
    return empty;
  }

  const context = await resolveActiveContext();
  if (!context) {
    return empty;
  }

  const db = getDb();
  const [rows, channelRows] = await Promise.all([
    db
      .select({
        source: reviewSources.source,
        isConnected: reviewSources.isConnected,
      })
      .from(reviewSources)
      .where(eq(reviewSources.teamId, context.teamId)),
    db
      .select()
      .from(channelConnections)
      .where(eq(channelConnections.teamId, context.teamId)),
  ]);

  const map: Partial<Record<ReviewSourceKey, boolean>> = {};
  for (const row of rows) {
    map[row.source as ReviewSourceKey] = row.isConnected;
  }

  // One connection per channel is what the UI manages. Prefer a live row over
  // a half-finished one so a leftover never hides the connection that works.
  const channels: Partial<Record<string, ChannelConnectionStatus>> = {};
  const liveFirst = [...channelRows].sort(
    (a, b) => Number(b.isActive) - Number(a.isActive),
  );
  for (const row of liveFirst) {
    if (channels[row.channel]) continue;
    channels[row.channel] = {
      id: row.id,
      externalId: row.externalId,
      displayName: row.displayName,
      isActive: row.isActive,
      authProvider: row.authProvider,
      provider: row.provider,
      setupState: readSetupState(row.isActive, row.metadata),
      credentialsMasked: maskStoredCredentials(row.credentials),
      authError: readNangoAuthError(row.metadata),
    };
  }

  // Reflect the REAL stored SMTP config for the active team.
  const smtp = await loadTeamSmtpSettings(context.teamId);
  const smtpConfigured = Boolean(
    smtp.enabled && smtp.host && smtp.fromEmail,
  );

  return {
    teamId: context.teamId,
    reviewSources: map,
    smtpConfigured,
    channels,
  };
}
