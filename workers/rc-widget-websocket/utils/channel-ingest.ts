import { dispatchWebhookEventByTeam } from './webhook-dispatch';
import { claimInboundEvent, hasNamedChannelContact, releaseInboundEvent, resolveChannelIntake, saveConversationPost } from './channel-intake';
import { CHANNEL_PROVIDERS } from './channel-providers';
import type { ChannelConnection, ChannelMeta, NormalizedInbound } from '../lib/types/channel.types';
import { createLogger } from './logger';

const log = createLogger('channel_ingest');

/**
 * Hand a verified inbound channel message to its conversation: resolve the
 * contact + conversation, forward into the ChatRoom Durable Object (trusted via
 * X-RC-API-KEY), and fire the customer webhooks. Shared by the generic channel
 * route (routes/channel-webhook.ts) and the shared Telegram bot's route
 * (routes/telegram-business-webhook.ts).
 */

/** Outbound reply address for a normalized inbound message. */
function replyAddress(msg: NormalizedInbound): string | null {
	return msg.threadRef || msg.from.externalUserId || msg.from.phone || msg.from.email || null;
}

/** What the chat room did with a forwarded message. */
export type ForwardOutcome = 'accepted' | 'duplicate' | 'failed';

/**
 * POST a trusted message into a conversation's ChatRoom DO (authenticated with
 * the RC API key). A redelivered message the room already took (same
 * externalMessageId) is 'duplicate', not an error.
 */
export async function forwardToChatRoomDetailed(env: Env, conversationId: string, teamId: string, body: Record<string, unknown>): Promise<ForwardOutcome> {
	const roomId = env.CHAT_ROOM?.idFromName(conversationId);
	const room = env.CHAT_ROOM?.get(roomId!);
	if (!room) {
		log.error('chat_room_namespace_unavailable');
		return 'failed';
	}

	const forwardUrl = new URL(`https://chat.internal/chat/${conversationId}/messages`);
	forwardUrl.searchParams.set('conversation_id', conversationId);
	forwardUrl.searchParams.set('team_id', teamId);

	const response = await room.fetch(
		new Request(forwardUrl.toString(), {
			method: 'POST',
			headers: {
				'Content-Type': 'application/json',
				'X-RC-API-KEY': env.RC_API_KEY,
			},
			body: JSON.stringify(body),
		}),
	);
	if (!response.ok) {
		log.error('chat_room_rejected_inbound_message', {
			conversationId,
			httpStatus: response.status,
			body: await response.text(),
		});
		return 'failed';
	}
	const result = (await response.json().catch(() => null)) as { duplicate?: boolean } | null;
	return result?.duplicate === true ? 'duplicate' : 'accepted';
}

/**
 * Same as forwardToChatRoomDetailed, as a boolean: whether the room took the
 * message as new. A duplicate and a failure are both false, so callers skip
 * their follow-up work.
 */
export async function forwardToChatRoom(env: Env, conversationId: string, teamId: string, body: Record<string, unknown>): Promise<boolean> {
	return (await forwardToChatRoomDetailed(env, conversationId, teamId, body)) === 'accepted';
}

/**
 * Give the provider a chance to fill in the sender's name (Meta webhooks carry
 * only an id) — once per contact: skipped when the message already has a name
 * or the team already holds a named contact for this sender. Never throws.
 */
async function enrichSender(env: Env, msg: NormalizedInbound, connection: ChannelConnection): Promise<NormalizedInbound> {
	const provider = CHANNEL_PROVIDERS[msg.channel];
	const senderId = msg.from.externalUserId;
	if (!provider?.enrichInbound || msg.from.name || !senderId) return msg;
	try {
		if (await hasNamedChannelContact(env, connection.teamId, msg.channel, senderId)) return msg;
		return await provider.enrichInbound(connection, msg);
	} catch (error) {
		log.warn('sender_enrichment_failed', { fn: 'enrichSender', status: 'error', channel: msg.channel, error });
		return msg;
	}
}

/** Best effort: never throws, and a failed lookup leaves what the webhook carried. */
async function attachPostDetails(env: Env, connection: ChannelConnection, conversationId: string, msg: NormalizedInbound): Promise<void> {
	try {
		const provider = CHANNEL_PROVIDERS[msg.channel];
		const details = msg.post && provider?.fetchPost ? await provider.fetchPost(connection, msg.post) : null;
		if (!details) return;
		const found = Object.fromEntries(Object.entries(details).filter(([, value]) => typeof value === 'string' && value));
		if (Object.keys(found).length === 0) return;
		await saveConversationPost(env, conversationId, found);
	} catch (error) {
		log.warn('post_details_failed', { fn: 'attachPostDetails', status: 'error', conversationId, error });
	}
}

/**
 * Process one inbound message: upsert contact + conversation for the owning
 * team, then forward into the ChatRoom DO as a trusted user message carrying
 * the channel's outbound address (ChannelMeta).
 */
export async function processInboundMessage(env: Env, rawMsg: NormalizedInbound, connection: ChannelConnection): Promise<void> {
	// Idempotency first, across ALL conversations: the provider's own id for this
	// message is claimed in the database before anything is created, so a webhook
	// delivered twice (even at the same instant) yields one message. Released again
	// if ingestion then fails, so the provider's retry is not taken for a repeat.
	const externalMessageId = rawMsg.externalMessageId ?? null;
	if (externalMessageId && !(await claimInboundEvent(env, connection.teamId, rawMsg.channel, externalMessageId))) {
		log.info('duplicate_inbound_event_dropped', {
			fn: 'processInboundMessage',
			status: 'skipped',
			channel: rawMsg.channel,
			teamId: connection.teamId,
			externalMessageId,
		});
		return;
	}

	try {
		await ingestInboundMessage(env, rawMsg, connection);
	} catch (error) {
		if (externalMessageId) await releaseInboundEvent(env, rawMsg.channel, externalMessageId);
		throw error;
	}
}

async function ingestInboundMessage(env: Env, rawMsg: NormalizedInbound, connection: ChannelConnection): Promise<void> {
	const externalMessageId = rawMsg.externalMessageId ?? null;
	const msg = await enrichSender(env, rawMsg, connection);
	const intake = await resolveChannelIntake(env, connection.teamId, msg);
	if (!intake) {
		if (externalMessageId) await releaseInboundEvent(env, rawMsg.channel, externalMessageId);
		return;
	}

	const channelMeta: ChannelMeta = {
		channel: msg.channel,
		externalId: msg.externalId,
		to: replyAddress(msg) ?? '',
	};

	const outcome = await forwardToChatRoomDetailed(env, intake.conversationId, intake.teamId, {
		content: msg.text,
		channelMeta,
		...(msg.externalMessageId ? { externalMessageId: msg.externalMessageId } : {}),
	});
	if (outcome === 'failed' && externalMessageId) await releaseInboundEvent(env, rawMsg.channel, externalMessageId);
	if (outcome !== 'accepted') return;

	// A new comment conversation: look up which post it is on (permalink, caption,
	// preview) so an agent can see it. After the forward, so the message itself is
	// never delayed by a Graph call.
	if (intake.conversationCreated && msg.surface === 'comment' && msg.post) {
		await attachPostDetails(env, connection, intake.conversationId, msg);
	}

	// Customer webhooks (fire-and-forget; delivery runs via the rc-webhooks queue).
	if (intake.contactCreated && intake.contactId) {
		void dispatchWebhookEventByTeam(env, intake.teamId, 'lead.created', {
			contactId: intake.contactId,
			conversationId: intake.conversationId,
			channel: msg.channel,
			name: msg.from.name ?? null,
			email: msg.from.email ?? null,
			phone: msg.from.phone ?? null,
		});
	}
	if (intake.conversationCreated) {
		void dispatchWebhookEventByTeam(env, intake.teamId, 'conversation.created', {
			conversationId: intake.conversationId,
			contactId: intake.contactId,
			channel: msg.channel,
		});
	}
	void dispatchWebhookEventByTeam(env, intake.teamId, 'message.received', {
		conversationId: intake.conversationId,
		contactId: intake.contactId,
		channel: msg.channel,
		content: msg.text,
	});
}
