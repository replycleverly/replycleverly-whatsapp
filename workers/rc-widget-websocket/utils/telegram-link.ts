import { withWritePgClient } from './pg';
import { getUuidV7 } from './keys';
import { createLogger } from './logger';

const log = createLogger('telegram_link');

/**
 * Database side of the shared Telegram bot (Telegram Business):
 *
 *   /start <code>         → redeemLinkCode + linkTelegramUser
 *   business_connection   → recordBusinessConnection
 *   either, once both are in → syncTelegramChannelConnection
 *
 * telegram_business_links holds one row per Telegram account: which business it
 * belongs to (team_id, set by /start) and the latest business connection
 * Telegram reported for it. The channel_connections row — what routing and
 * sending read — exists only while the link has a team AND an enabled business
 * connection; sync creates, updates or removes it to match.
 *
 * Every statement runs on the write connection: Telegram can deliver /start and
 * business_connection within milliseconds of each other, and each must see what
 * the other just wrote.
 */

export type TelegramBusinessLink = {
	telegram_user_id: string;
	team_id: string | null;
	business_connection_id: string | null;
	user_chat_id: string | null;
	is_enabled: boolean;
	can_reply: boolean;
	telegram_username: string | null;
	display_name: string | null;
};

const LINK_COLUMNS = `telegram_user_id::text AS telegram_user_id, team_id, business_connection_id,
	user_chat_id::text AS user_chat_id, is_enabled, can_reply, telegram_username, display_name`;

/** Hex SHA-256 — the form the dashboard stores link codes in. */
export async function sha256Hex(value: string): Promise<string> {
	const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value));
	return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

export async function getTelegramLink(env: Env, telegramUserId: string): Promise<TelegramBusinessLink | null> {
	const result = await withWritePgClient<TelegramBusinessLink>(
		env,
		`SELECT ${LINK_COLUMNS} FROM telegram_business_links WHERE telegram_user_id = $1::bigint`,
		[telegramUserId],
	);
	return result.rows[0] ?? null;
}

/** The business a still-valid code belongs to, without using it up. */
export async function peekLinkCodeTeam(env: Env, code: string): Promise<string | null> {
	const result = await withWritePgClient<{ team_id: string }>(
		env,
		`SELECT team_id FROM telegram_link_codes
		  WHERE code_hash = $1
		    AND used_at IS NULL
		    AND expires_at > now()`,
		[await sha256Hex(code)],
	);
	return result.rows[0]?.team_id ?? null;
}

/**
 * Use a link code. One conditional UPDATE makes it single-use and time-bound:
 * a second redemption, or one after expiry, matches no row. Returns the team
 * and the dashboard user who created the code, or null.
 */
export async function redeemLinkCode(env: Env, code: string): Promise<{ teamId: string; createdBy: string | null } | null> {
	const result = await withWritePgClient<{ team_id: string; created_by: string | null }>(
		env,
		`UPDATE telegram_link_codes
		    SET used_at = now()
		  WHERE code_hash = $1
		    AND used_at IS NULL
		    AND expires_at > now()
		  RETURNING team_id, created_by`,
		[await sha256Hex(code)],
	);
	const row = result.rows[0];
	return row ? { teamId: row.team_id, createdBy: row.created_by } : null;
}

/**
 * Tie a Telegram account to a business. Refused (returns null) when the account
 * already belongs to a DIFFERENT business — one Telegram account, one business;
 * that business has to disconnect it first. Re-linking to the same business is
 * fine and refreshes the name.
 */
export async function linkTelegramUser(
	env: Env,
	params: { telegramUserId: string; teamId: string; linkedBy: string | null; username: string | null; displayName: string | null },
): Promise<TelegramBusinessLink | null> {
	const result = await withWritePgClient<TelegramBusinessLink>(
		env,
		`INSERT INTO telegram_business_links
		   (telegram_user_id, team_id, linked_by, linked_at, telegram_username, display_name)
		 VALUES ($1::bigint, $2, $3, now(), $4, $5)
		 ON CONFLICT (telegram_user_id) DO UPDATE
		    SET team_id = EXCLUDED.team_id,
		        linked_by = EXCLUDED.linked_by,
		        linked_at = now(),
		        telegram_username = COALESCE(EXCLUDED.telegram_username, telegram_business_links.telegram_username),
		        display_name = COALESCE(EXCLUDED.display_name, telegram_business_links.display_name)
		  WHERE telegram_business_links.team_id IS NULL
		     OR telegram_business_links.team_id = EXCLUDED.team_id
		 RETURNING ${LINK_COLUMNS}`,
		[params.telegramUserId, params.teamId, params.linkedBy, params.username, params.displayName],
	);
	return result.rows[0] ?? null;
}

/**
 * Store the latest business_connection for a Telegram account, creating the
 * link row when the bot was added before /start (team_id stays NULL until then).
 * A connection id that changed (bot removed and added again) retires the old
 * channel_connections row first, so no row is left routing a dead connection.
 */
export async function recordBusinessConnection(
	env: Env,
	params: {
		telegramUserId: string;
		businessConnectionId: string;
		userChatId: string;
		isEnabled: boolean;
		canReply: boolean;
		username: string | null;
		displayName: string | null;
	},
): Promise<{ previous: TelegramBusinessLink | null; link: TelegramBusinessLink }> {
	const previous = await getTelegramLink(env, params.telegramUserId);
	if (previous?.business_connection_id && previous.business_connection_id !== params.businessConnectionId) {
		await deleteTelegramChannelConnection(env, previous.business_connection_id);
	}
	const result = await withWritePgClient<TelegramBusinessLink>(
		env,
		`INSERT INTO telegram_business_links
		   (telegram_user_id, business_connection_id, user_chat_id, is_enabled, can_reply, telegram_username, display_name)
		 VALUES ($1::bigint, $2, $3::bigint, $4, $5, $6, $7)
		 ON CONFLICT (telegram_user_id) DO UPDATE
		    SET business_connection_id = EXCLUDED.business_connection_id,
		        user_chat_id = EXCLUDED.user_chat_id,
		        is_enabled = EXCLUDED.is_enabled,
		        can_reply = EXCLUDED.can_reply,
		        telegram_username = COALESCE(EXCLUDED.telegram_username, telegram_business_links.telegram_username),
		        display_name = COALESCE(EXCLUDED.display_name, telegram_business_links.display_name)
		 RETURNING ${LINK_COLUMNS}`,
		[
			params.telegramUserId,
			params.businessConnectionId,
			params.userChatId,
			params.isEnabled,
			params.canReply,
			params.username,
			params.displayName,
		],
	);
	return { previous, link: result.rows[0] };
}

async function deleteTelegramChannelConnection(env: Env, businessConnectionId: string): Promise<void> {
	const result = await withWritePgClient(
		env,
		`DELETE FROM channel_connections
		  WHERE channel = 'telegram'
		    AND external_id = $1
		    AND auth_provider = 'telegram_business'`,
		[businessConnectionId],
	);
	if ((result.rowCount ?? 0) > 0) {
		log.info('channel_connection_removed', { fn: 'deleteTelegramChannelConnection', status: 'success', businessConnectionId });
	}
}

/**
 * Make the channel_connections row match the link: present while the link has a
 * business AND an enabled connection, gone otherwise. Removing the bot in
 * Telegram deletes only this configuration — the business's conversations and
 * messages stay. Returns whether a row now exists.
 *
 * An existing row keeps its is_active: that is the business's own on/off switch
 * in the dashboard, and a rights change in Telegram must not flip it back on.
 */
export async function syncTelegramChannelConnection(env: Env, link: TelegramBusinessLink): Promise<boolean> {
	if (!link.business_connection_id) return false;
	if (!link.team_id || !link.is_enabled) {
		await deleteTelegramChannelConnection(env, link.business_connection_id);
		return false;
	}

	const displayName = link.telegram_username ? `@${link.telegram_username}` : link.display_name;
	const telegram = { userId: link.telegram_user_id, userChatId: link.user_chat_id, canReply: link.can_reply };
	const result = await withWritePgClient(
		env,
		`INSERT INTO channel_connections
		   (id, team_id, channel, external_id, display_name, is_active, auth_provider, credentials, metadata)
		 VALUES ($1, $2, 'telegram', $3, $4, true, 'telegram_business', '{}'::jsonb, jsonb_build_object('telegram', $5::jsonb))
		 ON CONFLICT (channel, external_id) DO UPDATE
		    SET team_id = EXCLUDED.team_id,
		        display_name = EXCLUDED.display_name,
		        metadata = channel_connections.metadata || EXCLUDED.metadata,
		        updated_at = now()
		  WHERE channel_connections.auth_provider = 'telegram_business'`,
		[getUuidV7(), link.team_id, link.business_connection_id, displayName, JSON.stringify(telegram)],
	);
	const synced = (result.rowCount ?? 0) > 0;
	log.info('channel_connection_synced', {
		fn: 'syncTelegramChannelConnection',
		status: synced ? 'success' : 'skipped',
		teamId: link.team_id,
		businessConnectionId: link.business_connection_id,
		canReply: link.can_reply,
	});
	return synced;
}

/**
 * Turn the AI off for a conversation because the business replied by hand.
 * Only flips a conversation whose AI is on, so an agent's claim (which already
 * turned it off) is never touched. Returns whether this call turned it off.
 */
export async function pauseConversationAi(env: Env, conversationId: string): Promise<boolean> {
	const result = await withWritePgClient(
		env,
		`UPDATE conversations
		    SET ai_enabled = false,
		        updated_at = now()
		  WHERE id = $1
		    AND ai_enabled = true`,
		[conversationId],
	);
	return (result.rowCount ?? 0) > 0;
}
