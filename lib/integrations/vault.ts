import "server-only";

import { sql } from "drizzle-orm";

import { getDb } from "@/lib/db";

/**
 * Webhook signing secrets live in Supabase Vault (supabase_vault extension):
 * encrypted at rest, readable only through vault.decrypted_secrets. One secret
 * per webhook under the unique name `webhook_<team_id>_<webhook_id>` (webhooks
 * are team-scoped), resolved by name from ids already on the row/job — app
 * tables only ever hold the last four chars. Per-endpoint secrets keep rotation
 * and blast radius scoped to a single webhook.
 */

export function webhookSecretName(teamId: string, webhookId: string): string {
  return `webhook_${teamId}_${webhookId}`;
}

/**
 * External API connection credentials follow the same per-row scheme, keyed by
 * the owning team (connections are team-scoped) — `external_api_<team_id>_<id>`,
 * matching channel_/review_ secret naming. The connection id alone is unique;
 * the team_id prefix just namespaces a team's secrets together.
 */
export function externalApiSecretName(
  teamId: string,
  connectionId: string,
): string {
  return `external_api_${teamId}_${connectionId}`;
}

/**
 * Chat channel connection credentials (provider tokens), stored as a JSON
 * object string under one Vault secret per channel_connections row.
 */
export function channelSecretName(teamId: string, channelId: string): string {
  return `channel_${teamId}_${channelId}`;
}

/**
 * A business's webhook verify token for one channel (lib/channels/verify-token.ts),
 * a plain string under one Vault secret per team + channel. Independent of any
 * channel_connections row. Cannot collide with channelSecretName
 * (`channel_<uuid>_<uuid>`) or channelAppSecretName (`channel_app_…`).
 */
export function channelVerifyTokenSecretName(
  teamId: string,
  channel: string,
): string {
  return `channel_verify_${channel}_${teamId}`;
}

/**
 * Credentials of a PLATFORM app behind a Nango channel (ReplyCleverly's own
 * TikTok app, …) — one secret per channel, not per connection, so 700
 * businesses on TikTok share one. A JSON object string (`{ clientSecret,
 * webhookSecret? }`) copied from the Nango integration by
 * lib/channels/platform-app-secrets.ts; the chat worker reads it to verify
 * inbound webhooks for `auth_provider = 'nango'` rows. The one non-Nango
 * entry is `channel_app_telegram` (`{ botToken, webhookSecret, botId,
 * botUsername }`), our shared Telegram bot, written by
 * scripts/telegram/setup-platform-bot.mjs. Cannot collide with
 * channelSecretName: team ids are uuids, never "app".
 */
export function channelAppSecretName(channel: string): string {
  return `channel_app_${channel}`;
}

/**
 * Review platform credentials (API keys / tokens), stored as a JSON object
 * string under one Vault secret per review_sources row.
 */
export function reviewSecretName(teamId: string, sourceId: string): string {
  return `review_${teamId}_${sourceId}`;
}

/**
 * Identity-verification secret for the chat widget's setUser flow: the tenant
 * backend HMACs the visitor's userId/email with it, the chat worker verifies.
 * One secret per team.
 */
export function identitySecretName(teamId: string): string {
  return `identity_${teamId}`;
}

/**
 * A team's GetGabs `platformToken` — the 64-char, admin-equivalent credential
 * for that business's GetGabs account (lib/channels/getgabs). One secret per
 * team; `getgabs_accounts` keeps only the last four chars.
 */
export function getgabsSecretName(teamId: string): string {
  return `getgabs_${teamId}`;
}

/**
 * Per-business SMTP password for customer-facing email. One secret per team;
 * the non-secret SMTP settings live in `teams.email_config.smtp`.
 */
export function smtpSecretName(teamId: string): string {
  return `smtp_${teamId}`;
}

/** Store a new secret under `name`. Fails if the name already exists. */
export async function createVaultSecret(
  name: string,
  secret: string,
  description = "",
): Promise<void> {
  await getDb().execute(
    sql`select vault.create_secret(${secret}, ${name}, ${description})`,
  );
}

/** Read a decrypted secret by name, or null when missing. */
export async function getVaultSecretByName(
  name: string,
): Promise<string | null> {
  const rows = await getDb().execute(
    sql`select decrypted_secret from vault.decrypted_secrets where name = ${name} limit 1`,
  );
  const secret = (rows as Array<{ decrypted_secret?: unknown }>)[0]
    ?.decrypted_secret;
  return typeof secret === "string" ? secret : null;
}

/** Remove a secret by name. No-op when it does not exist. */
export async function deleteVaultSecretByName(name: string): Promise<void> {
  await getDb().execute(sql`delete from vault.secrets where name = ${name}`);
}
