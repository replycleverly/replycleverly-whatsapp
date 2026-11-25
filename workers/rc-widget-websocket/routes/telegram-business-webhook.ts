import { getChannelAppCredentials, getChannelConnection } from '../utils/channel-connections';
import { findOpenChannelConversation } from '../utils/channel-intake';
import { forwardToChatRoom, processInboundMessage } from '../utils/channel-ingest';
import { telegramDisplayName, telegramMessageText } from '../utils/telegram-text';
import { timingSafeEqual } from '../utils/hmac';
import { callTelegram } from '../utils/telegram-bot-api';
import {
	getTelegramLink,
	linkTelegramUser,
	pauseConversationAi,
	peekLinkCodeTeam,
	recordBusinessConnection,
	redeemLinkCode,
	syncTelegramChannelConnection,
	type TelegramBusinessLink,
} from '../utils/telegram-link';
import type { NormalizedInbound } from '../lib/types/channel.types';
import { createLogger } from '../utils/logger';

const log = createLogger('telegram_business_webhook');

/**
 * POST /channels/telegram (no `bot` parameter) — updates for ReplyCleverly's
 * SHARED bot, which businesses link to their own Telegram account through
 * Telegram Business.
 *
 *   message (private, "/start <code>")  link the Telegram account to the business
 *                                       whose dashboard issued the code
 *   business_connection                 the bot was added, changed or removed in
 *                                       the account's Telegram Business settings
 *   business_message                    a chat message on a linked account: from
 *                                       the client → normal intake (AI / agents);
 *                                       typed by the owner → saved as an agent
 *                                       message and the AI paused for that chat
 *   edited_/deleted_business_messages   acknowledged, not applied (v1)
 *
 * Every update must carry X-Telegram-Bot-Api-Secret-Token equal to the
 * platform bot's webhookSecret (Vault channel_app_telegram, written by the
 * dashboard's scripts/telegram/setup-platform-bot.mjs). A missing secret or a
 * mismatch is a 401 — fail closed: nothing else authenticates these updates.
 * Once verified, the update is acknowledged at once and processed in the
 * background (Telegram retries anything that is not a 2xx).
 */

type TelegramRecord = Record<string, unknown>;

const START_COMMAND = /^\/start(?:@\w+)?(?:\s+(\S+))?\s*$/;
/** The dashboard's codes are 43 chars of base64url; anything else is not one of ours. */
const LINK_CODE = /^[A-Za-z0-9_-]{16,64}$/;

const NOTICE = {
	connectFromDashboard:
		'To connect this Telegram account, open Settings → Integrations → Telegram in your ReplyCleverly dashboard and use the link there.',
	codeExpired: 'This link has expired or was already used. Open Connect Telegram in your ReplyCleverly dashboard for a new one.',
	linkedElsewhere: 'This Telegram account is already connected to another ReplyCleverly business. Disconnect it there first.',
	finishInTelegram: (botUsername: string | null) =>
		`Almost done. In Telegram, open Settings → Telegram Business → Chatbots, add ${botUsername ? `@${botUsername}` : 'this bot'}, choose the chats, and allow "Reply to messages".`,
	connected: 'Connected. ReplyCleverly will now answer the chats you shared with this bot.',
	repliesOff: 'Connected, but replies are off. In Telegram Business → Chatbots, allow "Reply to messages" so ReplyCleverly can answer.',
} as const;

function isRecord(v: unknown): v is TelegramRecord {
	return !!v && typeof v === 'object' && !Array.isArray(v);
}
function str(v: unknown): string | null {
	return typeof v === 'string' && v.length > 0 ? v : null;
}
/** Telegram ids are integers (some beyond 2^31); carried as decimal strings. */
function idOf(v: unknown): string | null {
	if (typeof v === 'number' && Number.isSafeInteger(v)) return String(v);
	if (typeof v === 'string' && /^-?\d{1,20}$/.test(v)) return v;
	return null;
}

type PlatformBot = { token: string; botUsername: string | null };

export async function handleTelegramBusinessWebhook(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
	const app = await getChannelAppCredentials(env, 'telegram');
	const token = str(app.botToken);
	const webhookSecret = str(app.webhookSecret);
	if (!token || !webhookSecret) {
		log.error('platform_bot_not_configured', { fn: 'handleTelegramBusinessWebhook', status: 'error' });
		return new Response('Unauthorized', { status: 401 });
	}
	const provided = request.headers.get('X-Telegram-Bot-Api-Secret-Token');
	if (!provided || !timingSafeEqual(provided, webhookSecret)) {
		log.warn('rejected_webhook_secret_mismatch', { fn: 'handleTelegramBusinessWebhook', status: 'error' });
		return new Response('Unauthorized', { status: 401 });
	}

	let update: unknown;
	try {
		update = await request.json();
	} catch {
		return Response.json({ ok: true, ignored: true });
	}
	if (!isRecord(update)) return Response.json({ ok: true, ignored: true });

	const bot: PlatformBot = { token, botUsername: str(app.botUsername) };
	ctx.waitUntil(
		processUpdate(env, bot, update).catch((error) => {
			log.error('update_processing_failed', { fn: 'handleTelegramBusinessWebhook', status: 'error', updateId: update.update_id, error });
		}),
	);
	return Response.json({ ok: true });
}

async function processUpdate(env: Env, bot: PlatformBot, update: TelegramRecord): Promise<void> {
	if (isRecord(update.message)) return await handleBotChatMessage(env, bot, update.message);
	if (isRecord(update.business_connection)) return await handleBusinessConnection(env, bot, update.business_connection);
	if (isRecord(update.business_message)) return await handleBusinessMessage(env, update.business_message);

	const kind = Object.keys(update).find((key) => key !== 'update_id') ?? 'unknown';
	log.info('telegram_update_skipped', { fn: 'processUpdate', status: 'skipped', kind, updateId: update.update_id });
}

/** A message to the bot itself, in its own private chat — only /start matters. */
async function handleBotChatMessage(env: Env, bot: PlatformBot, message: TelegramRecord): Promise<void> {
	const chat = isRecord(message.chat) ? message.chat : null;
	const from = isRecord(message.from) ? message.from : null;
	const chatId = idOf(chat?.id);
	const telegramUserId = idOf(from?.id);
	if (str(chat?.type) !== 'private' || !chatId || !telegramUserId) return;

	const command = str(message.text)?.match(START_COMMAND);
	if (!command) return; // Anything else said to the bot is not ours to answer.

	const code = command[1];
	if (!code || !LINK_CODE.test(code)) {
		await notify(bot, chatId, NOTICE.connectFromDashboard);
		return;
	}

	// Refuse an account that belongs to another business BEFORE spending the
	// code, so the customer can still use it once the other side disconnects.
	const existing = await getTelegramLink(env, telegramUserId);
	if (existing?.team_id) {
		const codeTeamId = await peekLinkCodeTeam(env, code);
		if (codeTeamId && codeTeamId !== existing.team_id) {
			log.warn('link_refused_account_linked_elsewhere', {
				fn: 'handleBotChatMessage',
				status: 'skipped',
				telegramUserId,
				teamId: codeTeamId,
			});
			await notify(bot, chatId, NOTICE.linkedElsewhere);
			return;
		}
	}
	const redeemed = await redeemLinkCode(env, code);
	if (!redeemed) {
		log.info('link_code_rejected', { fn: 'handleBotChatMessage', status: 'skipped', telegramUserId });
		await notify(bot, chatId, NOTICE.codeExpired);
		return;
	}

	const link = await linkTelegramUser(env, {
		telegramUserId,
		teamId: redeemed.teamId,
		linkedBy: redeemed.createdBy,
		username: str(from?.username),
		displayName: telegramDisplayName(from),
	});
	if (!link) {
		// Linked to another business between the check and this write.
		await notify(bot, chatId, NOTICE.linkedElsewhere);
		return;
	}
	log.info('telegram_account_linked', { fn: 'handleBotChatMessage', status: 'success', telegramUserId, teamId: redeemed.teamId });

	const connected = await syncTelegramChannelConnection(env, link);
	await notify(bot, chatId, connected ? (link.can_reply ? NOTICE.connected : NOTICE.repliesOff) : NOTICE.finishInTelegram(bot.botUsername));
}

/** The bot was added to, changed on, or removed from an account's Telegram Business settings. */
async function handleBusinessConnection(env: Env, bot: PlatformBot, connection: TelegramRecord): Promise<void> {
	const user = isRecord(connection.user) ? connection.user : null;
	const telegramUserId = idOf(user?.id);
	const businessConnectionId = str(connection.id);
	const userChatId = idOf(connection.user_chat_id);
	if (!telegramUserId || !businessConnectionId || !userChatId) {
		log.warn('business_connection_malformed', { fn: 'handleBusinessConnection', status: 'skipped' });
		return;
	}
	// Bot API 9.0 moved can_reply under `rights`; older payloads carry it at the top level.
	const rights = isRecord(connection.rights) ? connection.rights : null;
	const canReply = (rights ? rights.can_reply : connection.can_reply) === true;
	const isEnabled = connection.is_enabled === true;

	const { previous, link } = await recordBusinessConnection(env, {
		telegramUserId,
		businessConnectionId,
		userChatId,
		isEnabled,
		canReply,
		username: str(user?.username),
		displayName: telegramDisplayName(user),
	});
	const connected = await syncTelegramChannelConnection(env, link);
	log.info('business_connection_recorded', {
		fn: 'handleBusinessConnection',
		status: 'success',
		telegramUserId,
		teamId: link.team_id,
		isEnabled,
		canReply,
		connected,
	});

	// Tell the owner what to do next — only when something changed for them,
	// so a rights tweak or a redelivered update doesn't repeat a message.
	if (!isEnabled) return;
	if (!link.team_id) {
		if (!previous?.is_enabled || previous.business_connection_id !== businessConnectionId) {
			await notify(bot, userChatId, NOTICE.connectFromDashboard);
		}
		return;
	}
	if (connected && hasChanged(previous, link)) {
		await notify(bot, userChatId, link.can_reply ? NOTICE.connected : NOTICE.repliesOff);
	}
}

function hasChanged(previous: TelegramBusinessLink | null, link: TelegramBusinessLink): boolean {
	return (
		!previous ||
		!previous.is_enabled ||
		previous.can_reply !== link.can_reply ||
		previous.business_connection_id !== link.business_connection_id
	);
}

/**
 * A message in one of the linked account's private chats. Telegram sends both
 * directions: the client's messages (from.id === chat.id) and the owner's own
 * (from.id is the owner). Our replies carry `sender_business_bot` and were
 * saved when we sent them, so they are skipped here.
 */
async function handleBusinessMessage(env: Env, message: TelegramRecord): Promise<void> {
	const businessConnectionId = str(message.business_connection_id);
	const chat = isRecord(message.chat) ? message.chat : null;
	const from = isRecord(message.from) ? message.from : null;
	const chatId = idOf(chat?.id);
	const fromId = idOf(from?.id);
	if (!businessConnectionId || str(chat?.type) !== 'private' || !chatId || !fromId) return;
	if (message.sender_business_bot != null) return;

	const text = telegramMessageText(message);
	if (!text) return;

	const connection = await getChannelConnection(env, 'telegram', businessConnectionId);
	if (!connection || connection.authProvider !== 'telegram_business') {
		log.info('no_active_connection_for_business_message', { fn: 'handleBusinessMessage', status: 'skipped', businessConnectionId });
		return;
	}

	if (fromId === chatId) {
		const inbound: NormalizedInbound = {
			channel: 'telegram',
			externalId: businessConnectionId,
			from: { name: telegramDisplayName(from), externalUserId: chatId },
			text,
			threadRef: chatId,
		};
		await processInboundMessage(env, inbound, connection);
		return;
	}

	// The owner replied by hand in their own Telegram app. Save it so the inbox
	// shows the whole chat, and take the AI out of that chat — a human is
	// handling it. Only an open conversation is joined; one is never started.
	const conversationId = await findOpenChannelConversation(env, connection.teamId, 'telegram', chatId);
	if (!conversationId) {
		log.info('owner_message_without_open_conversation', { fn: 'handleBusinessMessage', status: 'skipped', teamId: connection.teamId });
		return;
	}
	const aiPaused = await pauseConversationAi(env, conversationId);
	const accepted = await forwardToChatRoom(env, conversationId, connection.teamId, {
		content: text,
		sender: 'agent',
		fromChannel: true,
		aiPaused,
	});
	log.info('owner_message_saved', {
		fn: 'handleBusinessMessage',
		status: accepted ? 'success' : 'error',
		convId: conversationId,
		teamId: connection.teamId,
		aiPaused,
	});
}

/** A message from the bot in its own private chat with the owner. Best effort. */
async function notify(bot: PlatformBot, chatId: string, text: string): Promise<void> {
	const result = await callTelegram(bot.token, 'sendMessage', { chat_id: chatId, text });
	if (!result.ok) {
		log.warn('bot_notice_failed', { fn: 'notify', status: 'error', httpStatus: result.httpStatus, description: result.description });
	}
}
