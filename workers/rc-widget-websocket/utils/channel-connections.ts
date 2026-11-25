import { queryPgRead } from './pg';
import type { ChannelConnection } from '../lib/types/channel.types';
import { createLogger } from './logger';

const log = createLogger('channel_connections');

/**
 * Lookups against `channel_connections` — the table mapping an external
 * messaging-channel account (WhatsApp phone-number id, Facebook page id,
 * Twilio number, inbound email address, ...) to the team that owns it.
 *
 * Real provider credentials live in Supabase Vault under
 * `channel_<team_id>_<connection_id>` (see the dashboard's
 * lib/integrations/vault.ts); the row's `credentials` column only holds a
 * masked display map. The query below decrypts the secret in the same
 * statement via `vault.decrypted_secrets` — the Hyperdrive role (postgres)
 * has SELECT on that view. Legacy rows that predate Vault storage fall back
 * to the row's credentials jsonb.
 *
 * A Nango row also gets its PLATFORM app's credentials (`channel_app_<channel>`
 * — one secret per channel, copied from the Nango integration by the
 * dashboard's lib/channels/platform-app-secrets.ts), decrypted in the same
 * statement. routes/channel-webhook.ts verifies those rows' inbound webhooks
 * with it. A telegram_business row gets the shared Telegram bot's secret the
 * same way (written by the dashboard's scripts/telegram/setup-platform-bot.mjs):
 * its sendReply needs the bot token. Only fetched for those two kinds of row;
 * every other row gets null.
 */

type ChannelConnectionRow = {
	id: string;
	team_id: string;
	channel: string;
	external_id: string;
	auth_provider: string | null;
	provider: string | null;
	waba_id: string | null;
	created_at: Date | string | null;
	credentials: unknown;
	metadata: unknown;
	vault_credentials: string | null;
	vault_app_credentials: string | null;
};

/** auth_provider values the worker understands; anything else hardens to 'manual'. */
const KNOWN_AUTH_PROVIDERS = new Set(['manual', 'nango', 'dualhook', 'meta_embedded', 'telegram_business']);

/**
 * Business-wide channel kill switch, applied to every lookup below — plus the
 * platform's suspension flag and the org-wide switch above it.
 *
 * `teams.status` is account lifecycle, owned by the platform and written only
 * by the admin app: 'SUSPENDED_BY_ADMIN' takes the business off the air, and
 * the tenant cannot clear it from their dashboard. The widget path
 * (getChatbotScriptByToken in utils/supabase.ts) has always filtered on it —
 * without it here a suspended business kept sending and receiving on WhatsApp,
 * Instagram and Messenger while its widget was dark.
 *
 * `teams.channels_enabled` is the tenant's single "take this business off the
 * air" toggle (Settings → Profile → Business overview → Channels). Joining it
 * here means one edit covers BOTH directions for every provider channel —
 * inbound webhook intake in routes/channel-webhook.ts and outbound sends — so
 * WhatsApp, Instagram, Messenger and the rest all go quiet together. The web
 * widget is gated separately, at getChatbotScriptByToken in utils/supabase.ts.
 *
 * `organizations.is_deleted` is the level above: set when the org owner deletes
 * their account (dashboard lib/org/deletion.ts). That teardown also clears
 * `channels_enabled` on every team, so this join is belt-and-braces — but the
 * org flag is the durable one, and it is what the dashboard, the public API
 * and billing all key off. Keep the two in sync.
 *
 * The last condition is the PLAN gate: the channel's catalog row
 * (integration_providers.plan_permission_key — `enabled_channels` for chat
 * channels) must be enabled on the org's plan. That is the plan's assignment
 * value, else the permission's default_value, counted as on when it is 'true'
 * or 'all'. It mirrors the dashboard's requireChannelPlan (lib/integrations/
 * catalog.ts), so a downgraded org's existing connections stop sending and
 * receiving at the next message instead of only being locked in the UI. A
 * channel with no catalog row, no plan key, or a key missing from
 * plan_permissions is not blocked — the same "ungated" reading the dashboard
 * uses. Only global catalog rows (team_id IS NULL) count, so a team-private
 * entry can never gate or ungate a standard channel.
 */
const TEAM_CHANNELS_ENABLED_JOIN = `INNER JOIN teams t
			     ON t.id = cc.team_id
			    AND t.channels_enabled = true
			    AND t.status = 'ACTIVE'
			   INNER JOIN organizations o
			     ON o.id = t.org_id
			    AND o.is_deleted = false
			    AND NOT EXISTS (
			      SELECT 1
			        FROM integration_providers ip
			        INNER JOIN plan_permissions pp
			          ON pp.permission_code = ip.plan_permission_key
			         AND pp.is_active = true
			        LEFT JOIN plan_permissions_assignment ppa
			          ON ppa.permission_code = pp.permission_code
			         AND ppa.plan_id = o.org_plan_id
			         AND ppa.is_active = true
			       WHERE ip.channel_key = cc.channel
			         AND ip.team_id IS NULL
			         AND lower(btrim(COALESCE(ppa.limit_value, pp.default_value))) NOT IN ('true', 'all')
			    )`;

/** Column list shared by every lookup below (Vault secret decrypted inline). */
const CONNECTION_COLUMNS = `cc.id, cc.team_id, cc.channel, cc.external_id, cc.auth_provider, cc.provider, cc.waba_id, cc.credentials, cc.metadata, cc.created_at,
		        (SELECT ds.decrypted_secret
		           FROM vault.decrypted_secrets ds
		          WHERE ds.name = 'channel_' || cc.team_id || '_' || cc.id
		          LIMIT 1) AS vault_credentials,
		        CASE WHEN cc.auth_provider IN ('nango', 'telegram_business') THEN
		          (SELECT ds.decrypted_secret
		             FROM vault.decrypted_secrets ds
		            WHERE ds.name = 'channel_app_' || cc.channel
		            LIMIT 1)
		        END AS vault_app_credentials`;

/** The platform app's credentials (`{ clientSecret, webhookSecret? }`), or {} when absent/malformed. */
function parseAppCredentials(row: ChannelConnectionRow): Record<string, unknown> {
	return parseSecretObject(row.vault_app_credentials);
}

/** A Vault secret holding a JSON object, or {} when absent/malformed (callers then fail closed). */
function parseSecretObject(secret: string | null): Record<string, unknown> {
	if (!secret) return {};
	try {
		const parsed: unknown = JSON.parse(secret);
		if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
			return parsed as Record<string, unknown>;
		}
	} catch {
		/* malformed secret — treated as absent, so verification fails closed */
	}
	return {};
}

function parseCredentials(row: ChannelConnectionRow): Record<string, unknown> {
	if (row.vault_credentials) {
		try {
			const parsed: unknown = JSON.parse(row.vault_credentials);
			if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
				return parsed as Record<string, unknown>;
			}
		} catch {
			/* malformed secret — fall back to the row value */
		}
	}
	if (row.credentials && typeof row.credentials === 'object' && !Array.isArray(row.credentials)) {
		return row.credentials as Record<string, unknown>;
	}
	return {};
}

function toConnection(row: ChannelConnectionRow): ChannelConnection {
	return {
		id: row.id,
		teamId: row.team_id,
		channel: row.channel,
		externalId: row.external_id,
		// Preserve every provider the worker knows (manual | nango | dualhook |
		// meta_embedded | telegram_business); a null/unknown value hardens to the stricter 'manual'
		// (fail-closed inbound). Do NOT collapse dualhook/meta_embedded here —
		// routes/channel-webhook.ts verifies each of them differently.
		authProvider:
			row.auth_provider && KNOWN_AUTH_PROVIDERS.has(row.auth_provider)
				? (row.auth_provider as ChannelConnection['authProvider'])
				: 'manual',
		provider: row.provider ?? null,
		wabaId: row.waba_id,
		createdAt: row.created_at ? new Date(row.created_at).toISOString() : null,
		credentials: parseCredentials(row),
		appCredentials: parseAppCredentials(row),
		metadata:
			row.metadata && typeof row.metadata === 'object' && !Array.isArray(row.metadata) ? (row.metadata as Record<string, unknown>) : {},
	};
}

/**
 * Find the active connection that owns a provider account (channel +
 * external id), with credentials hydrated from Vault. Returns null when no
 * active connection exists or the lookup fails.
 */
export async function getChannelConnection(env: Env, channel: string, externalId: string): Promise<ChannelConnection | null> {
	if (!channel || !externalId) return null;
	try {
		const result = await queryPgRead<ChannelConnectionRow>(
			env,
			`SELECT ${CONNECTION_COLUMNS}
			   FROM channel_connections cc
			   ${TEAM_CHANNELS_ENABLED_JOIN}
			  WHERE cc.channel = $1
			    AND cc.external_id = $2
			    AND cc.is_active = true
			  LIMIT 1`,
			[channel, externalId],
		);
		const row = result.rows[0];
		if (!row) return null;
		return toConnection(row);
	} catch (error) {
		log.error('look_up_channel_connection_failed', { channel, externalId, error });
		return null;
	}
}

/**
 * All active connections on a channel (across teams), with Vault credentials.
 * Used by the Meta webhook GET handshake, where the payload-free request can't
 * identify a specific connection but the verify token must match one of them.
 * Bounded: connections are one-per-provider-account, so the set stays small.
 */
export async function getChannelConnectionsByChannel(env: Env, channel: string): Promise<ChannelConnection[]> {
	if (!channel) return [];
	try {
		const result = await queryPgRead<ChannelConnectionRow>(
			env,
			`SELECT ${CONNECTION_COLUMNS}
			   FROM channel_connections cc
			   ${TEAM_CHANNELS_ENABLED_JOIN}
			  WHERE cc.channel = $1
			    AND cc.is_active = true
			  ORDER BY cc.created_at ASC
			  LIMIT 500`,
			[channel],
		);
		return result.rows.map(toConnection);
	} catch (error) {
		log.error('list_channel_connections_failed', { channel, error });
		return [];
	}
}

/**
 * Find the first active connection for a team on a given channel, with Vault
 * credentials. Fallback used for outbound sends when the provider account id
 * is unknown (e.g. conversations ingested before ChannelMeta was stored).
 */
export async function getActiveChannelConnection(env: Env, teamId: string, channel: string): Promise<ChannelConnection | null> {
	if (!teamId || !channel) return null;
	try {
		const result = await queryPgRead<ChannelConnectionRow>(
			env,
			`SELECT ${CONNECTION_COLUMNS}
			   FROM channel_connections cc
			   ${TEAM_CHANNELS_ENABLED_JOIN}
			  WHERE cc.team_id = $1
			    AND cc.channel = $2
			    AND cc.is_active = true
			  ORDER BY cc.created_at ASC
			  LIMIT 1`,
			[teamId, channel],
		);
		const row = result.rows[0];
		if (!row) return null;
		return toConnection(row);
	} catch (error) {
		log.error('look_up_team_channel_connection_failed', { teamId, channel, error });
		return null;
	}
}

/**
 * The business's own webhook verify token (`channel_verify_<channel>_<teamId>`),
 * saved from the dashboard independently of any connection so it can be pasted
 * into Meta first. Null when none is saved or the lookup fails.
 */
export async function getTeamVerifyToken(env: Env, teamId: string, channel: string): Promise<string | null> {
	if (!teamId || !channel) return null;
	try {
		const result = await queryPgRead<{ decrypted_secret: string | null }>(
			env,
			`SELECT ds.decrypted_secret
			   FROM vault.decrypted_secrets ds
			  WHERE ds.name = 'channel_verify_' || $2::text || '_' || $1::text
			  LIMIT 1`,
			[teamId, channel],
		);
		const value = result.rows[0]?.decrypted_secret;
		return typeof value === 'string' && value.length > 0 ? value : null;
	} catch (error) {
		log.error('look_up_team_verify_token_failed', { teamId, channel, error });
		return null;
	}
}

/**
 * A platform app's credentials straight from Vault (`channel_app_<channel>`),
 * independent of any connection row. The shared Telegram bot needs this: its
 * `/start` and `business_connection` updates arrive before the business has a
 * channel_connections row, yet must still be verified against the bot's
 * webhook secret. Returns {} when absent, malformed or unreadable, so the
 * caller fails closed.
 */
export async function getChannelAppCredentials(env: Env, channel: string): Promise<Record<string, unknown>> {
	if (!channel) return {};
	try {
		const result = await queryPgRead<{ secret: string | null }>(
			env,
			`SELECT ds.decrypted_secret AS secret
			   FROM vault.decrypted_secrets ds
			  WHERE ds.name = 'channel_app_' || $1
			  LIMIT 1`,
			[channel],
		);
		return parseSecretObject(result.rows[0]?.secret ?? null);
	} catch (error) {
		log.error('look_up_channel_app_credentials_failed', { channel, error });
		return {};
	}
}
