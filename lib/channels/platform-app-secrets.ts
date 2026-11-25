import "server-only";

import { eq } from "drizzle-orm";

import { getDb } from "@/lib/db";
import { channelConnections } from "@/lib/db/schema";
import {
  channelAppSecretName,
  createVaultSecret,
  deleteVaultSecretByName,
  getVaultSecretByName,
} from "@/lib/integrations/vault";

import {
  getNangoIntegrationCredentials,
  resolveNangoProviderConfigKey,
} from "./nango";

/**
 * Platform app secrets: Nango → Vault.
 *
 * A Nango channel runs on ONE platform app per provider (ReplyCleverly's TikTok
 * app, …), and that app's secret is what the provider signs inbound webhooks
 * with. It is entered exactly once — on the Nango integration — and copied from
 * there into Vault under `channel_app_<channel>` (channelAppSecretName). The
 * chat worker decrypts it in the same query that loads the connection
 * (workers/rc-widget-websocket/utils/channel-connections.ts) and verifies every
 * `auth_provider = 'nango'` delivery with it, failing closed when it's absent.
 *
 * So adding a provider needs no GitHub secret, workflow edit or worker deploy,
 * and rotating a secret is a change in Nango that the next sync picks up.
 *
 * Synced on every Nango connect (finalize) and by the 6-hourly
 * /api/cron/refresh-channel-tokens run.
 */

export type AppSecretSyncResult = "updated" | "unchanged" | "missing";

/** Copy one channel's platform app secret from its Nango integration into Vault. */
export async function syncChannelAppSecret(
  channel: string,
): Promise<AppSecretSyncResult> {
  const providerConfigKey = await resolveNangoProviderConfigKey(channel);
  if (!providerConfigKey) return "missing";
  const credentials = await getNangoIntegrationCredentials(providerConfigKey);
  if (!credentials) return "missing";

  const value = JSON.stringify(
    credentials.webhookSecret
      ? {
          clientSecret: credentials.clientSecret,
          webhookSecret: credentials.webhookSecret,
        }
      : { clientSecret: credentials.clientSecret },
  );
  const name = channelAppSecretName(channel);
  // Rewrite only on change, so a 6-hourly sync doesn't churn Vault rows.
  if ((await getVaultSecretByName(name)) === value) return "unchanged";
  await deleteVaultSecretByName(name);
  await createVaultSecret(
    name,
    value,
    `Platform app credentials for the ${channel} channel (from Nango)`,
  );
  return "updated";
}

export type AppSecretSyncTotals = Record<AppSecretSyncResult | "failed", number>;

/**
 * Sync every channel that has at least one Nango connection. Scoped to live
 * connections rather than the whole catalog so `missing` always means webhooks
 * that are actually being rejected — a catalog channel whose Nango integration
 * isn't set up yet has nobody connected, and finalize syncs on first connect.
 */
export async function syncAllChannelAppSecrets(): Promise<AppSecretSyncTotals> {
  const rows = await getDb()
    .selectDistinct({ channelKey: channelConnections.channel })
    .from(channelConnections)
    .where(eq(channelConnections.authProvider, "nango"));

  const totals: AppSecretSyncTotals = {
    updated: 0,
    unchanged: 0,
    missing: 0,
    failed: 0,
  };
  for (const { channelKey } of rows) {
    if (!channelKey) continue;
    try {
      totals[await syncChannelAppSecret(channelKey)] += 1;
    } catch (error) {
      console.error(
        "[channels] platform app secret sync failed",
        { channel: channelKey },
        error,
      );
      totals.failed += 1;
    }
  }
  return totals;
}
