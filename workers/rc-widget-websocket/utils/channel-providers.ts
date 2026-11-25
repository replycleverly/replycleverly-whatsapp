import type { ChannelConnection, ChannelProvider, InboundPost, NormalizedInbound } from '../lib/types/channel.types';
import { createLogger } from './logger';
import { sendTelegramText } from './telegram-bot-api';
import { telegramDisplayName, telegramMessageText } from './telegram-text';
import { splitMessageText } from './message-text';
import { withWhatsAppTransports } from './whatsapp-transports';
import { COMMENT_THREAD_PREFIX, STORY_THREAD_PREFIX, storyRecipient } from './channel-surface';
import { youtubeProvider } from './youtube-provider';

const log = createLogger('channel_providers');

/**
 * Per-channel provider adapters, ported from the Next.js pipeline
 * (lib/channels/providers.ts) so inbound webhooks land in this worker.
 *
 * Every provider implements:
 *  - verify?      : webhook verification handshake (e.g. Meta hub.challenge).
 *  - parseInbound : turn a raw webhook payload into NormalizedInbound[].
 *  - sendReply    : push an outbound reply back to the customer.
 *
 * Parsers MUST be defensive: webhooks come from third parties and may arrive in
 * unexpected shapes, with delivery receipts, status events, etc. Return [] (or
 * null) rather than throwing — the route always answers 200 so providers don't
 * retry-storm us.
 *
 * Some sendReply implementations are guarded stubs: they perform the send only
 * when credentials are present, otherwise warn (see TODO(dev) notes).
 */

/* ── small safe-access helpers (webhook payloads are untyped/untrusted) ── */

function isRecord(v: unknown): v is Record<string, unknown> {
	return !!v && typeof v === 'object' && !Array.isArray(v);
}
function asArray(v: unknown): unknown[] {
	return Array.isArray(v) ? v : [];
}
function str(v: unknown): string | null {
	return typeof v === 'string' && v.length > 0 ? v : null;
}

/**
 * Build a sendReply stub. Calls `doSend` only when credentials look present;
 * otherwise logs a clear, actionable warning. Never throws.
 */
function makeSendReply(
	channel: string,
	hasCredentials: (c: Record<string, unknown>) => boolean,
	doSend: (connection: ChannelConnection, c: Record<string, unknown>, to: string, text: string) => Promise<void>,
): ChannelProvider['sendReply'] {
	return async (connection, to, text) => {
		try {
			const c = connection.credentials ?? {};
			if (!hasCredentials(c)) {
				log.warn('send_reply_not_configured', { channel });
				return;
			}
			await doSend(connection, c, to, text);
		} catch (error) {
			log.error('send_reply_failed_for', { channel, error });
		}
	};
}

/* ──────────────────────────── Meta (Graph) ────────────────────────────
 * Shared parser for WhatsApp Cloud API / Messenger / Instagram / Facebook.
 * Inbound shapes:
 *  - entry[].changes[].value.messages[]      WhatsApp DMs
 *  - entry[].changes[] field="feed"          Facebook Page comments
 *  - entry[].changes[] field="comments"      Instagram comments
 *  - entry[].changes[] field="mentions"      Instagram @-mentions in comments
 *  - entry[].messaging[]                     Messenger/Instagram DMs, including
 *                                            IG story replies (reply_to.story)
 *                                            and story mentions (attachment).
 * externalId = the business account the event was sent TO (phone_number_id /
 * page id / IG account id). Comment threads use a "comment:<id>" threadRef so
 * outbound replies route to the Graph comment endpoints (see metaSendReply).
 */

export { COMMENT_THREAD_PREFIX };

/** Words shown for a Messenger / Instagram DM attachment that came without text. */
const META_ATTACHMENT_PLACEHOLDERS: Record<string, string> = {
	image: '[Sent a photo]',
	video: '[Sent a video]',
	audio: '[Sent a voice message]',
	file: '[Sent a file]',
	share: '[Shared a post]',
	ig_post: '[Shared a post]',
	ig_reel: '[Shared a reel]',
	reel: '[Shared a reel]',
	sticker: '[Sent a sticker]',
	like_heart: '[Sent a ❤️]',
	location: '[Shared a location]',
	template: '[Sent a message card]',
};

/** A readable line for a text-less DM with attachments, or null when there are none. */
function metaAttachmentPlaceholder(message: Record<string, unknown>): string | null {
	const attachments = asArray(message.attachments).filter(isRecord);
	if (attachments.length === 0) return message.is_unsupported === true ? '[Sent a message type ReplyCleverly cannot show]' : null;
	const first = str(attachments[0].type) ?? '';
	const line = META_ATTACHMENT_PLACEHOLDERS[first] ?? '[Sent an attachment]';
	return attachments.length > 1 ? `${line} (+${attachments.length - 1} more)` : line;
}

/** `{ post }` for a spread into a NormalizedInbound, or nothing when there is no detail. */
function postOf(post: InboundPost): { post?: InboundPost } {
	const kept: InboundPost = {};
	for (const [key, value] of Object.entries(post)) {
		if (typeof value === 'string' && value) kept[key as keyof InboundPost] = value;
	}
	return Object.keys(kept).length > 0 ? { post: kept } : {};
}

/**
 * The top-level comment a Facebook reply belongs to, or null for a top-level
 * comment. Facebook's `parent_id` is the POST for a top-level comment and the
 * parent comment for a reply, so a parent that equals the post is no parent at
 * all — treating it as one would put every comment on a post into one thread.
 */
function facebookParentComment(value: Record<string, unknown>): string | null {
	const parent = str(value.parent_id);
	return parent && parent !== str(value.post_id) ? parent : null;
}

function metaParseInbound(channel: string) {
	return (body: unknown): NormalizedInbound[] | null => {
		if (!isRecord(body)) return null;
		const out: NormalizedInbound[] = [];

		for (const entryRaw of asArray(body.entry)) {
			if (!isRecord(entryRaw)) continue;
			// page id / IG account id / WABA id (echo guard + fallback externalId)
			const entryId = str(entryRaw.id);

			for (const changeRaw of asArray(entryRaw.changes)) {
				if (!isRecord(changeRaw)) continue;
				const field = str(changeRaw.field);
				const value = isRecord(changeRaw.value) ? changeRaw.value : null;
				if (!value) continue;

				// Facebook Page comments: field="feed", value.item="comment".
				if (field === 'feed') {
					if (str(value.item) !== 'comment' || str(value.verb) !== 'add') continue;
					const from = isRecord(value.from) ? value.from : null;
					const fromId = str(from?.id);
					const commentId = str(value.comment_id);
					const text = str(value.message);
					// Our own page's replies come back through this webhook — skip.
					if (!entryId || !fromId || !commentId || !text || fromId === entryId) continue;
					out.push({
						channel,
						externalId: entryId,
						from: { name: str(from?.name), externalUserId: fromId },
						text,
						// Thread on the top-level comment so follow-ups share a conversation.
						threadRef: `${COMMENT_THREAD_PREFIX}${facebookParentComment(value) ?? commentId}`,
						surface: 'comment',
						externalMessageId: commentId,
						...postOf({ id: str(value.post_id), url: isRecord(value.post) ? str(value.post.permalink_url) : null }),
					});
					continue;
				}

				// Instagram comments: field="comments", value = the comment object.
				if (field === 'comments' || field === 'live_comments') {
					const from = isRecord(value.from) ? value.from : null;
					const fromId = str(from?.id);
					const commentId = str(value.id);
					const text = str(value.text);
					if (!entryId || !fromId || !commentId || !text || fromId === entryId) continue;
					const parent = isRecord(value.parent) ? str(value.parent.id) : str(value.parent_id);
					out.push({
						channel,
						externalId: entryId,
						from: { name: str(from?.username), externalUserId: fromId },
						text,
						threadRef: `${COMMENT_THREAD_PREFIX}${parent ?? commentId}`,
						surface: 'comment',
						externalMessageId: commentId,
						...postOf({ id: isRecord(value.media) ? str(value.media.id) : null, mediaType: isRecord(value.media) ? str(value.media.media_product_type) : null }),
					});
					continue;
				}

				// Instagram @-mentions in comments/captions: field="mentions".
				// Payload carries ids only (no text) — synthesize a readable line.
				if (field === 'mentions') {
					const commentId = str(value.comment_id);
					if (!entryId || !commentId) continue;
					out.push({
						channel,
						externalId: entryId,
						from: { externalUserId: `mention-${commentId}` },
						text: '[Mentioned your account in a comment]',
						threadRef: `${COMMENT_THREAD_PREFIX}${commentId}`,
						surface: 'comment',
						externalMessageId: `mention-${commentId}`,
						...postOf({ id: str(value.media_id) }),
					});
					continue;
				}

				// WhatsApp Cloud API style: changes[].value.messages[]
				const meta = isRecord(value.metadata) ? value.metadata : null;
				// The business number/account the customer messaged.
				const externalId = str(meta?.phone_number_id) ?? str(value.id) ?? entryId;

				const contactsArr = asArray(value.contacts);
				const profileName = (() => {
					const first = contactsArr[0];
					if (!isRecord(first)) return null;
					const profile = isRecord(first.profile) ? first.profile : null;
					return str(profile?.name);
				})();

				for (const msgRaw of asArray(value.messages)) {
					if (!isRecord(msgRaw)) continue;
					const fromId = str(msgRaw.from);
					const textBody = isRecord(msgRaw.text) ? str(msgRaw.text.body) : null;
					if (!externalId || !fromId || !textBody) continue;
					out.push({
						channel,
						externalId,
						// entry[].id is the WABA id for WhatsApp — carried so the webhook
						// route can validate dualhook inbound against the stored waba_id.
						wabaId: channel === 'whatsapp' ? entryId : null,
						from: {
							name: profileName,
							phone: channel === 'whatsapp' ? fromId : null,
							externalUserId: fromId,
						},
						text: textBody,
						threadRef: fromId,
						...(str(msgRaw.id) ? { externalMessageId: str(msgRaw.id)! } : {}),
					});
				}
			}

			// Messenger / Instagram style: messaging[]
			for (const evtRaw of asArray(entryRaw.messaging)) {
				if (!isRecord(evtRaw)) continue;
				const sender = isRecord(evtRaw.sender) ? evtRaw.sender : null;
				const recipient = isRecord(evtRaw.recipient) ? evtRaw.recipient : null;
				const message = isRecord(evtRaw.message) ? evtRaw.message : null;
				const senderId = str(sender?.id);
				// externalId = the page/account the webhook is for. entry[].id is
				// that object's id on every Meta surface (the Page for Messenger, the
				// IG professional account for Instagram — `/me` user_id under
				// Instagram Login); recipient.id is the fallback.
				const externalId = entryId ?? str(recipient?.id);
				if (!externalId || !senderId) continue;
				// Echoes of our own outbound sends arrive with is_echo — skip them.
				if (message && message.is_echo === true) continue;

				let textBody = str(message?.text);
				let isStory = false;
				let storyPost: InboundPost | null = null;

				// IG story reply: a DM carrying reply_to.story — keep the story
				// context so agents/AI know what the customer is reacting to.
				const replyTo = message && isRecord(message.reply_to) ? message.reply_to : null;
				const story = replyTo && isRecord(replyTo.story) ? replyTo.story : null;
				if (story && textBody) {
					textBody = `[Replied to your story] ${textBody}`;
					isStory = true;
					storyPost = { id: str(story.id), url: str(story.url), mediaType: 'STORY' };
				}

				// IG story mention: a DM whose only content is a story_mention
				// attachment (no text) — synthesize a readable line with the URL.
				if (!textBody && message) {
					const mention = asArray(message.attachments)
						.filter(isRecord)
						.find((a) => str(a.type) === 'story_mention');
					if (mention) {
						const payload = isRecord(mention.payload) ? mention.payload : null;
						const url = str(payload?.url);
						textBody = `[Mentioned you in their story]${url ? ` ${url}` : ''}`;
						isStory = true;
						storyPost = { url, mediaType: 'STORY' };
					}
				}

				// Media with no text (photo, voice note, reel share …) still reaches
				// the inbox as a readable line instead of vanishing.
				if (!textBody && message) {
					textBody = metaAttachmentPlaceholder(message);
				}

				if (!textBody) continue;
				out.push({
					channel,
					externalId,
					from: { externalUserId: senderId },
					text: textBody,
					// A story reaction is a public surface, not a chat: its own thread, so it
					// never merges into the sender's DM conversation (see channel-surface.ts).
					threadRef: isStory ? `${STORY_THREAD_PREFIX}${senderId}` : senderId,
					...(isStory ? { surface: 'story' as const, ...postOf(storyPost ?? {}) } : {}),
					...(str(message?.mid) ? { externalMessageId: str(message?.mid)! } : {}),
				});
			}
		}

		return out;
	};
}

/**
 * Throw when a Graph call failed, so makeSendReply logs it as
 * send_reply_failed_for instead of the reply silently vanishing. Graph reports
 * errors as non-2xx with an `error` object.
 */
async function assertGraphOk(res: Response, surface: string): Promise<void> {
	if (res.ok) return;
	const body = await res.text().catch(() => '');
	throw new Error(`Meta ${surface} failed: HTTP ${res.status} ${body.slice(0, 300)}`);
}

/** Per-message text caps: Instagram DMs take 1000 characters, Messenger 2000. */
const META_DM_TEXT_LIMIT: Record<string, number> = { instagram: 1000 };
const META_DM_TEXT_LIMIT_DEFAULT = 2000;

/**
 * True for an Instagram row connected through Instagram Login: its token is an
 * Instagram user token for graph.instagram.com (dashboard
 * lib/channels/instagram-oauth.ts). Every other Meta row carries a Page token
 * for graph.facebook.com.
 */
function usesInstagramLogin(c: Record<string, unknown>): boolean {
	return str(c.apiHost) === 'instagram';
}

/**
 * Meta sendReply (WhatsApp Cloud API / Messenger Send API / Instagram
 * Messaging / comment replies). The exact endpoint + payload differ per
 * surface; all use a Graph POST with a Bearer token. A "comment:<id>" address
 * routes to the comment-reply edge instead of the DM Send API.
 *
 * `text` is already plain (ChatRoom.deliverToChannel strips the Markdown for
 * every channel but Telegram); DMs over the channel's cap go out as several
 * messages.
 */
function metaSendReply(channel: string): ChannelProvider['sendReply'] {
	return makeSendReply(
		channel,
		(c) => Boolean(str(c.accessToken) || str(c.pageAccessToken)),
		async (connection, c, to, text) => {
			const token = str(c.accessToken) ?? str(c.pageAccessToken);
			const instagramLogin = channel === 'instagram' && usesInstagramLogin(c);
			const host = instagramLogin ? 'https://graph.instagram.com' : 'https://graph.facebook.com';
			const graphVersion = str(c.graphVersion) ?? (instagramLogin ? 'v25.0' : 'v21.0');
			const authJson = {
				Authorization: `Bearer ${token}`,
				'Content-Type': 'application/json',
			};

			if (channel === 'whatsapp') {
				// TODO(dev): credentials = { accessToken, phoneNumberId, graphVersion? }.
				const phoneNumberId = str(c.phoneNumberId) ?? connection.externalId;
				await fetch(`https://graph.facebook.com/${graphVersion}/${phoneNumberId}/messages`, {
					method: 'POST',
					headers: authJson,
					body: JSON.stringify({
						messaging_product: 'whatsapp',
						to,
						type: 'text',
						text: { body: text },
					}),
				});
				return;
			}

			// Comment thread: reply on the comment object, not via DM.
			// Facebook Pages use the /comments edge; Instagram uses /replies.
			if (to.startsWith(COMMENT_THREAD_PREFIX)) {
				const commentId = to.slice(COMMENT_THREAD_PREFIX.length);
				const edge = channel === 'instagram' ? 'replies' : 'comments';
				const res = await fetch(`${host}/${graphVersion}/${encodeURIComponent(commentId)}/${edge}`, {
					method: 'POST',
					headers: authJson,
					body: JSON.stringify({ message: text }),
				});
				await assertGraphOk(res, 'comment reply');
				return;
			}

			// DMs. Instagram Login: POST graph.instagram.com/<IG_ID>/messages.
			// Messenger and Facebook-Login Instagram: the Page's /me/messages.
			const url = instagramLogin
				? `${host}/${graphVersion}/${encodeURIComponent(connection.externalId)}/messages`
				: `${host}/${graphVersion}/me/messages`;
			const limit = META_DM_TEXT_LIMIT[channel] ?? META_DM_TEXT_LIMIT_DEFAULT;
			for (const part of splitMessageText(text, limit)) {
				const res = await fetch(url, {
					method: 'POST',
					headers: authJson,
					body: JSON.stringify({
						recipient: { id: storyRecipient(to) },
						message: { text: part },
						...(instagramLogin ? {} : { messaging_type: 'RESPONSE' }),
					}),
				});
				await assertGraphOk(res, 'Send API');
			}
		},
	);
}

// Note: the Meta GET handshake (hub.verify_token) and X-Hub-Signature-256
// verification live in routes/channel-webhook.ts — they need the connection's
// per-team credentials, which only the route resolves.
/**
 * Look up the sender's name for a Messenger / Instagram DM. The webhook carries
 * only their scoped id; the profile is readable once they have messaged the
 * business. Instagram Login: graph.instagram.com/<IGSID>?fields=name,username;
 * Facebook Login: the same fields from graph.facebook.com with the Page token,
 * or first_name/last_name for a Messenger PSID. Comments already carry the
 * author's name, so only DMs are looked up.
 */
function metaEnrichInbound(channel: string): NonNullable<ChannelProvider['enrichInbound']> {
	return async (connection, msg) => {
		const senderId = msg.from.externalUserId;
		if (msg.from.name || !senderId || senderId.startsWith('mention-') || msg.threadRef?.startsWith(COMMENT_THREAD_PREFIX)) {
			return msg;
		}
		const c = connection.credentials;
		const token = str(c.accessToken) ?? str(c.pageAccessToken);
		if (!token) return msg;
		const instagramLogin = channel === 'instagram' && usesInstagramLogin(c);
		const host = instagramLogin ? 'https://graph.instagram.com' : 'https://graph.facebook.com';
		const graphVersion = str(c.graphVersion) ?? (instagramLogin ? 'v25.0' : 'v21.0');
		const fields = channel === 'instagram' ? 'name,username' : 'first_name,last_name';
		try {
			const res = await fetch(`${host}/${graphVersion}/${encodeURIComponent(senderId)}?fields=${fields}`, {
				headers: { Authorization: `Bearer ${token}` },
				signal: AbortSignal.timeout(5000),
			});
			if (!res.ok) {
				log.warn('sender_profile_lookup_failed', { fn: 'metaEnrichInbound', status: 'error', channel, httpStatus: res.status });
				return msg;
			}
			const profile: unknown = await res.json();
			if (!isRecord(profile)) return msg;
			const fullName = str(profile.name) ?? ([str(profile.first_name), str(profile.last_name)].filter(Boolean).join(' ') || null);
			const username = str(profile.username);
			const name = fullName ?? (username ? `@${username}` : null);
			return name ? { ...msg, from: { ...msg.from, name } } : msg;
		} catch (error) {
			log.warn('sender_profile_lookup_failed', { fn: 'metaEnrichInbound', status: 'error', channel, error });
			return msg;
		}
	};
}

/**
 * WhatsApp: Meta's payload shape and sender, plus the transport switch — a
 * connection whose `provider` is 'getgabs' replies through GetGabs instead
 * (utils/whatsapp-transports.ts). Inbound for such a row never reaches
 * parseInbound: routes/channel-webhook.ts hands it to its own handler first.
 */
function whatsappProvider(): ChannelProvider {
	const meta = metaProvider('whatsapp');
	return { ...meta, sendReply: withWhatsAppTransports(meta.sendReply) };
}

function metaProvider(channel: string): ChannelProvider {
	return {
		parseInbound: metaParseInbound(channel),
		sendReply: metaSendReply(channel),
		// WhatsApp webhooks already carry the contact's profile name.
		...(channel === 'whatsapp' ? {} : { enrichInbound: metaEnrichInbound(channel), fetchPost: metaFetchPost(channel) }),
	};
}

/**
 * Look up the post a comment is on: permalink, caption and a preview image.
 * Instagram Login reads graph.instagram.com with the Instagram token; Facebook
 * (and Facebook-Login Instagram) read graph.facebook.com with the Page token.
 * A story has no lookup. Best effort — a refused or failed call returns null
 * and the conversation keeps what the webhook carried.
 */
function metaFetchPost(channel: string): NonNullable<ChannelProvider['fetchPost']> {
	return async (connection, post) => {
		if (!post.id || post.mediaType === 'STORY') return null;
		const c = connection.credentials;
		const token = str(c.accessToken) ?? str(c.pageAccessToken);
		if (!token) return null;
		const instagramLogin = channel === 'instagram' && usesInstagramLogin(c);
		const host = instagramLogin ? 'https://graph.instagram.com' : 'https://graph.facebook.com';
		const graphVersion = str(c.graphVersion) ?? (instagramLogin ? 'v25.0' : 'v21.0');
		const fields = channel === 'instagram' ? 'permalink,caption,media_type,thumbnail_url,media_url' : 'permalink_url,message,full_picture';
		try {
			const res = await fetch(`${host}/${graphVersion}/${encodeURIComponent(post.id)}?fields=${fields}`, {
				headers: { Authorization: `Bearer ${token}` },
				signal: AbortSignal.timeout(5000),
			});
			if (!res.ok) {
				log.warn('post_lookup_failed', { fn: 'metaFetchPost', status: 'error', channel, httpStatus: res.status });
				return null;
			}
			const json: unknown = await res.json();
			if (!isRecord(json)) return null;
			const text = str(json.caption) ?? str(json.message);
			return {
				url: str(json.permalink) ?? str(json.permalink_url),
				caption: text ? text.slice(0, 300) : null,
				mediaType: str(json.media_type),
				thumbnailUrl: str(json.thumbnail_url) ?? str(json.media_url) ?? str(json.full_picture),
			};
		} catch (error) {
			log.warn('post_lookup_failed', { fn: 'metaFetchPost', status: 'error', channel, error });
			return null;
		}
	};
}

/* ──────────────────────────── Twilio (SMS / Voice) ────────────────────────
 * Twilio posts application/x-www-form-urlencoded. The route passes the parsed
 * form fields as a plain object via `body`. externalId = To (your number).
 */
function twilioParseInbound(channel: string) {
	return (body: unknown): NormalizedInbound[] | null => {
		if (!isRecord(body)) return null;
		const to = str(body.To);
		const from = str(body.From);
		const text = str(body.Body) ?? str(body.SpeechResult);
		if (!to || !from || !text) return [];
		return [
			{
				channel,
				externalId: to,
				from: { phone: from, externalUserId: from },
				text,
				threadRef: from,
			},
		];
	};
}

function twilioSendReply(channel: string): ChannelProvider['sendReply'] {
	return makeSendReply(
		channel,
		(c) => Boolean(str(c.accountSid) && str(c.authToken)),
		async (connection, c, to, text) => {
			// TODO(dev): credentials = { accountSid, authToken, messagingServiceSid? }.
			// From number is this connection's externalId (your Twilio number).
			const accountSid = str(c.accountSid) ?? '';
			const authToken = str(c.authToken) ?? '';
			const from = str(c.from) ?? connection.externalId;
			if (channel === 'voice') {
				// TODO(dev): voice replies are TwiML/Say, not a Messages POST. Return
				// TwiML from the webhook response instead of calling the REST API.
				log.warn('send_reply_unsupported_for_voice', { channel: 'voice' });
				return;
			}
			const params = new URLSearchParams({ To: to, From: from, Body: text });
			const messagingServiceSid = str(c.messagingServiceSid);
			if (messagingServiceSid) {
				params.delete('From');
				params.set('MessagingServiceSid', messagingServiceSid);
			}
			await fetch(`https://api.twilio.com/2010-04-01/Accounts/${accountSid}/Messages.json`, {
				method: 'POST',
				headers: {
					Authorization: `Basic ${btoa(`${accountSid}:${authToken}`)}`,
					'Content-Type': 'application/x-www-form-urlencoded',
				},
				body: params.toString(),
			});
		},
	);
}

function twilioProvider(channel: string): ChannelProvider {
	return {
		parseInbound: twilioParseInbound(channel),
		sendReply: twilioSendReply(channel),
	};
}

/* ──────────────────────────── Telegram ────────────────────────────
 * Two kinds of connection share /channels/telegram:
 *  - a customer's OWN bot (auth_provider 'manual'): the dashboard registered its
 *    webhook as /channels/telegram?bot=<botId>, because Telegram never puts the
 *    bot's id in an update. Parsed here, through the generic route.
 *  - our SHARED bot linked through Telegram Business ('telegram_business'): no
 *    `bot` parameter. routes/channel-webhook.ts hands those to
 *    routes/telegram-business-webhook.ts before this parser is reached.
 * Only private chats are taken; threadRef / reply address = chat.id.
 */

const telegramProvider: ChannelProvider = {
	parseInbound(body, _headers, searchParams) {
		if (!isRecord(body)) return null;
		const botId = searchParams.get('bot');
		// Shared-bot updates never reach here (see the block comment); an update
		// without a bot id cannot be routed to a connection.
		if (!botId || !/^\d{1,20}$/.test(botId)) return [];
		const message = isRecord(body.message) ? body.message : null;
		if (!message) return [];
		const chat = isRecord(message.chat) ? message.chat : null;
		if (str(chat?.type) !== 'private' || chat?.id == null) return [];
		const chatId = String(chat.id);
		const text = telegramMessageText(message);
		if (!text) return [];
		const fromObj = isRecord(message.from) ? message.from : null;
		return [
			{
				channel: 'telegram',
				externalId: botId,
				from: { name: telegramDisplayName(fromObj), externalUserId: chatId },
				text,
				threadRef: chatId,
			},
		];
	},
	async sendReply(connection, to, text) {
		const target: Record<string, unknown> = { chat_id: to };
		let token: string | null;
		if (connection.authProvider === 'telegram_business') {
			// The shared bot answers AS the business account: the platform bot's
			// token plus the business connection the conversation arrived on.
			token = str(connection.appCredentials.botToken);
			target.business_connection_id = connection.externalId;
			const telegramMeta = isRecord(connection.metadata.telegram) ? connection.metadata.telegram : null;
			if (telegramMeta?.canReply === false) {
				log.warn('send_reply_skipped_reply_right_missing', {
					fn: 'telegramSendReply',
					status: 'skipped',
					channel: 'telegram',
					connectionId: connection.id,
					teamId: connection.teamId,
				});
				return;
			}
		} else {
			token = str(connection.credentials.botToken);
		}
		if (!token) {
			log.warn('send_reply_not_configured', { fn: 'telegramSendReply', channel: 'telegram', connectionId: connection.id });
			return;
		}
		await sendTelegramText(token, target, text, {
			channel: 'telegram',
			connectionId: connection.id,
			teamId: connection.teamId,
			authProvider: connection.authProvider,
		});
	},
};

/* ──────────────────────────── LINE ────────────────────────────
 * body.events[]: { source.userId, message.text, replyToken, destination }.
 * externalId = destination (your LINE bot/channel id).
 */
const lineProvider: ChannelProvider = {
	parseInbound(body) {
		if (!isRecord(body)) return null;
		const destination = str(body.destination);
		const out: NormalizedInbound[] = [];
		for (const evtRaw of asArray(body.events)) {
			if (!isRecord(evtRaw)) continue;
			const source = isRecord(evtRaw.source) ? evtRaw.source : null;
			const message = isRecord(evtRaw.message) ? evtRaw.message : null;
			const userId = str(source?.userId);
			const text = str(message?.text);
			const externalId = destination ?? str(evtRaw.destination);
			if (!externalId || !userId || !text) continue;
			out.push({
				channel: 'line',
				externalId,
				from: { externalUserId: userId },
				text,
				// The push API targets the userId; the one-time replyToken expires in
				// ~1 min, far shorter than an agent/AI turn, so it is not carried.
				threadRef: userId,
			});
		}
		return out;
	},
	sendReply: makeSendReply(
		'line',
		(c) => Boolean(str(c.channelAccessToken)),
		async (_connection, c, to, text) => {
			// TODO(dev): credentials = { channelAccessToken }. Uses the push API with
			// the userId (reply API needs the short-lived replyToken).
			const token = str(c.channelAccessToken) ?? '';
			await fetch('https://api.line.me/v2/bot/message/push', {
				method: 'POST',
				headers: {
					Authorization: `Bearer ${token}`,
					'Content-Type': 'application/json',
				},
				body: JSON.stringify({ to, messages: [{ type: 'text', text }] }),
			});
		},
	),
};

/* ──────────────────────────── Twitter / X (DMs) ────────────────────────
 * Account Activity API: body.direct_message_events[] +
 * body.for_user_id (the recipient = your account). Message text lives at
 * message_create.message_data.text; sender at message_create.sender_id.
 */
const twitterProvider: ChannelProvider = {
	parseInbound(body) {
		if (!isRecord(body)) return null;
		const forUserId = str(body.for_user_id); // your account id = externalId
		const out: NormalizedInbound[] = [];
		for (const evtRaw of asArray(body.direct_message_events)) {
			if (!isRecord(evtRaw)) continue;
			const mc = isRecord(evtRaw.message_create) ? evtRaw.message_create : null;
			const senderId = str(mc?.sender_id);
			const md = mc && isRecord(mc.message_data) ? mc.message_data : null;
			const text = str(md?.text);
			const target = mc && isRecord(mc.target) ? mc.target : null;
			const externalId = forUserId ?? str(target?.recipient_id);
			if (!externalId || !senderId || !text) continue;
			// Don't echo our own outbound DMs back into intake.
			if (senderId === externalId) continue;
			out.push({
				channel: 'twitter',
				externalId,
				from: { externalUserId: senderId },
				text,
				threadRef: senderId,
			});
		}
		return out;
	},
	sendReply: makeSendReply(
		'twitter',
		(c) => Boolean(str(c.bearerToken) || str(c.accessToken)),
		async (_connection, c, to, text) => {
			// TODO(dev): X DM send requires OAuth 1.0a user context or OAuth2 user
			// token with dm.write scope. credentials = { accessToken | bearerToken,
			// (and OAuth1 fields if using v1.1) }. Endpoint shape varies by API tier;
			// this is a placeholder POST to the v2 DM endpoint.
			const token = str(c.accessToken) ?? str(c.bearerToken) ?? '';
			await fetch(`https://api.twitter.com/2/dm_conversations/with/${encodeURIComponent(to)}/messages`, {
				method: 'POST',
				headers: {
					Authorization: `Bearer ${token}`,
					'Content-Type': 'application/json',
				},
				body: JSON.stringify({ text }),
			});
		},
	),
};

/* ──────────────────────────── Email (generic) ────────────────────────
 * Generic inbound-email JSON (from an ESP inbound-parse webhook normalized to
 * { to, from, subject, text }). externalId = to (your inbound address).
 */
const emailProvider: ChannelProvider = {
	parseInbound(body) {
		if (!isRecord(body)) return null;
		const to = str(body.to);
		const from = str(body.from);
		const subject = str(body.subject);
		const textBody = str(body.text);
		const text = subject && textBody ? `${subject}\n\n${textBody}` : (textBody ?? subject);
		if (!to || !from || !text) return [];
		return [
			{
				channel: 'email',
				externalId: to,
				from: { email: from, externalUserId: from },
				text,
				// Use the email thread/message id if the ESP provides one.
				threadRef: str(body.threadId) ?? str(body.messageId) ?? from,
			},
		];
	},
	sendReply: makeSendReply(
		'email',
		(c) => Boolean(str(c.apiKey) || str(c.smtpUrl)),
		async (connection, c, to, text) => {
			// TODO(dev): wire your ESP send (SendGrid/Postmark/Resend/SES). Example
			// credentials = { apiKey, fromAddress } or { smtpUrl }. `to` is the
			// customer's email; from = c.fromAddress or connection.externalId.
			const apiKey = str(c.apiKey);
			const fromAddress = str(c.fromAddress) ?? connection.externalId;
			if (!apiKey) {
				log.warn('send_reply_email_api_key_missing', { channel: 'email' });
				return;
			}
			// Example (Resend-style) — adjust to your ESP's API.
			await fetch('https://api.resend.com/emails', {
				method: 'POST',
				headers: {
					Authorization: `Bearer ${apiKey}`,
					'Content-Type': 'application/json',
				},
				body: JSON.stringify({
					from: fromAddress,
					to,
					subject: 'Re: your message',
					text,
				}),
			});
		},
	),
};

/* ──────────────────────────── TikTok (DMs + comments) ────────────────────
 * TikTok delivers webhooks as an envelope:
 *   { client_key, event, create_time, user_openid, content }
 * where `content` is a SERIALIZED JSON STRING of the event data and
 * `user_openid` identifies the authorized business account (our side).
 * Signature: TikTok-Signature "t=<ts>,s=<hmac>" — verified in
 * utils/channel-signature.ts with the app's client secret: the connection's own
 * clientSecret for a manual row, the platform app's (Vault channel_app_tiktok,
 * synced from Nango) for a Nango row (routes/channel-webhook.ts).
 *
 * Two surfaces share the one /channels/tiktok endpoint, told apart by `event`:
 *  - DMs (Business Messaging, e.g. "im.message.receive") → threadRef is
 *    "conv:<conversation_id>" or the sender's open_id; replies go through
 *    /business/message/send/.
 *  - Comments on the business's videos (Accounts API "comment.update") →
 *    threadRef "comment:<video_id>:<top-level comment_id>"; replies go through
 *    /business/comment/reply/create/, which needs BOTH ids.
 *
 * Both APIs are partner-gated and their payloads undocumented publicly, so the
 * parsers read the common aliases defensively. TODO(dev): confirm field names
 * against a real delivery (the skip logs below name the keys that arrived).
 */

const TIKTOK_API = 'https://business-api.tiktok.com/open_api/v1.3';

/** Reply-address prefix for a TikTok conversation id (vs a user open_id). */
const TIKTOK_CONV_PREFIX = 'conv:';

/** `content` arrives as a JSON string (sometimes an object) — normalize it. */
function tiktokContent(body: Record<string, unknown>): Record<string, unknown> | null {
	if (isRecord(body.content)) return body.content;
	const raw = str(body.content);
	if (!raw) return null;
	try {
		const parsed: unknown = JSON.parse(raw);
		return isRecord(parsed) ? parsed : null;
	} catch {
		return null;
	}
}

function parseTikTokMessage(content: Record<string, unknown>, businessId: string | null): NormalizedInbound[] {
	const message = isRecord(content.message) ? content.message : null;
	const from = isRecord(content.from) ? content.from : null;
	const senderId =
		str(content.from_user_id) ?? str(content.sender_open_id) ?? str(content.sender_id) ?? str(from?.id) ?? str(from?.open_id);
	const text =
		str(content.text) ??
		str(message?.text) ??
		str(content.message_text) ??
		(typeof content.message === 'string' ? str(content.message) : null);
	const conversationId = str(content.conversation_id) ?? (isRecord(content.conversation) ? str(content.conversation.id) : null);
	const externalId = str(content.business_id) ?? businessId;

	if (!externalId || !senderId || !text) return [];
	// Don't echo our own outbound messages back into intake.
	if (senderId === externalId) return [];

	return [
		{
			channel: 'tiktok',
			externalId,
			from: { name: str(from?.nickname) ?? str(content.from_user_nickname), externalUserId: senderId },
			text,
			threadRef: conversationId ? `${TIKTOK_CONV_PREFIX}${conversationId}` : senderId,
		},
	];
}

function parseTikTokComment(content: Record<string, unknown>, businessId: string | null): NormalizedInbound[] {
	// comment.update also fires on deletes and visibility changes — only a newly
	// created comment/reply is something to answer.
	const action = str(content.action) ?? str(content.event_type) ?? str(content.type) ?? '';
	if (/delet|remov|hid|visib/i.test(action)) return [];

	const externalId = str(content.business_id) ?? businessId;
	const commentId = str(content.comment_id) ?? str(content.id);
	const videoId = str(content.video_id) ?? str(content.item_id);
	const parentId = str(content.parent_comment_id) ?? str(content.parent_id) ?? str(content.reply_to_comment_id);
	const text = str(content.text) ?? str(content.comment_text) ?? str(content.comment);
	const authorId =
		str(content.user_id) ?? str(content.comment_user_id) ?? str(content.commenter_open_id) ?? str(content.from_user_id) ?? str(content.open_id);
	if (!externalId || !commentId || !videoId || !text || !authorId) return [];

	// Echo guard, fail-SAFE: our own public replies come back through this same
	// webhook, and answering them would loop the AI against itself in public.
	// TikTok's comment objects carry `owner` (posted by the video owner); open_ids
	// are app-scoped, so an id comparison alone can't be trusted. Process a
	// comment ONLY when the payload positively says the author isn't the owner.
	const owner = content.owner ?? content.is_owner ?? content.is_owner_comment;
	if (owner !== false || authorId === externalId) {
		if (owner === undefined) {
			log.warn('tiktok_comment_skipped_owner_flag_missing', { externalId, commentId, keys: Object.keys(content) });
		}
		return [];
	}

	return [
		{
			channel: 'tiktok',
			externalId,
			from: {
				name: str(content.display_name) ?? str(content.username) ?? str(content.unique_identifier),
				externalUserId: authorId,
			},
			text,
			// Thread on the top-level comment so follow-ups share a conversation.
			threadRef: `${COMMENT_THREAD_PREFIX}${videoId}:${parentId ?? commentId}`,
			surface: 'comment',
			externalMessageId: commentId,
			...postOf({ id: videoId, mediaType: 'VIDEO' }),
		},
	];
}

/**
 * POST to the TikTok Business API and throw on failure. It reports most errors
 * (an expired token among them) as HTTP 200 with a non-zero `code`, so check
 * both — makeSendReply logs the throw as send_reply_failed_for.
 */
async function tiktokPost(path: string, accessToken: string, payload: Record<string, unknown>): Promise<void> {
	const res = await fetch(`${TIKTOK_API}${path}`, {
		method: 'POST',
		headers: {
			'Access-Token': accessToken,
			'Content-Type': 'application/json',
		},
		body: JSON.stringify(payload),
	});
	const body = await res.text();
	let code: unknown = null;
	try {
		const parsed: unknown = JSON.parse(body);
		code = isRecord(parsed) ? parsed.code : null;
	} catch {
		code = null;
	}
	if (!res.ok || code !== 0) {
		throw new Error(`TikTok ${path} failed: HTTP ${res.status} ${body.slice(0, 300)}`);
	}
}

const tiktokProvider: ChannelProvider = {
	parseInbound(body) {
		if (!isRecord(body)) return null;
		const event = str(body.event) ?? '';
		const content = tiktokContent(body);
		if (!content) return [];
		// The business account the event was sent TO (our side).
		const businessId = str(body.user_openid);

		if (/comment/i.test(event)) return parseTikTokComment(content, businessId);
		// Inbound DMs (e.g. "im.message.receive"); ack everything else (delivery
		// receipts, authorization events, ...) with [].
		if (/message/i.test(event) && /receive/i.test(event)) return parseTikTokMessage(content, businessId);
		return [];
	},
	sendReply: makeSendReply(
		'tiktok',
		(c) => Boolean(str(c.accessToken)),
		async (connection, c, to, text) => {
			// credentials = { accessToken, businessId? } (+ clientSecret on a manual
			// row). A Nango row's accessToken is refreshed into Vault by
			// /api/cron/refresh-channel-tokens — it lives 24 hours.
			const accessToken = str(c.accessToken) ?? '';
			const businessId = str(c.businessId) ?? connection.externalId;

			// Comment thread "comment:<video_id>:<comment_id>": public reply.
			if (to.startsWith(COMMENT_THREAD_PREFIX)) {
				const ref = to.slice(COMMENT_THREAD_PREFIX.length);
				const sep = ref.indexOf(':');
				if (sep <= 0) throw new Error(`TikTok comment address is malformed: ${to}`);
				await tiktokPost('/business/comment/reply/create/', accessToken, {
					business_id: businessId,
					video_id: ref.slice(0, sep),
					comment_id: ref.slice(sep + 1),
					text,
				});
				return;
			}

			// DM. TODO(dev): the Business Messaging send spec is partner-gated —
			// confirm the body field names against your app's docs at
			// business-api.tiktok.com (Business Messaging API > Send messages).
			const isConversation = to.startsWith(TIKTOK_CONV_PREFIX);
			await tiktokPost('/business/message/send/', accessToken, {
				business_id: businessId,
				...(isConversation ? { conversation_id: to.slice(TIKTOK_CONV_PREFIX.length) } : { recipient_open_id: to }),
				message_type: 'text',
				text,
			});
		},
	),
};

/* ──────────────────────────── Threads ────────────────────────────
 * Threads has no DMs in its API — only public replies to the account's posts
 * (field "replies") and @-mentions (field "mentions"), both delivered by the
 * Threads webhook. Meta signs them with X-Hub-Signature-256 keyed with the
 * Threads app secret, so the route treats `threads` like the other Meta
 * providers (platform app secret from Vault, channel_app_threads).
 *
 * Payload: { target_id, values: { field, value } }. target_id is the media id for replies
 * and the mentioned user id for mentions, so externalId is root_post.owner_id for replies and
 * target_id for mentions (the connected account's `/me` id, see dashboard
 * lib/channels/threads-oauth.ts). The reply address "comment:<media id>" makes
 * the answer a public reply under that reply / mention (threads + reply_to_id).
 * TODO(dev): confirm field names against a real delivery (the skip log below
 * names the keys that arrived).
 */

const THREADS_API = 'https://graph.threads.net/v1.0';

/** Threads caps a post (and so a reply) at 500 characters. */
const THREADS_TEXT_LIMIT = 500;

/** Meta ids can arrive as strings or numbers. */
function threadsId(value: unknown): string | null {
	return str(value) ?? (typeof value === 'number' ? String(value) : null);
}

function parseThreadsValue(field: string, value: Record<string, unknown>, targetId: string | null): NormalizedInbound[] {
	const mediaId = str(value.id);
	const text = str(value.text);
	const username = str(value.username);
	const rootPost = isRecord(value.root_post) ? value.root_post : null;
	// For a reply, target_id is the MEDIA id, so the connected account is the owner of the root post
	// (needs threads_read_replies). For a mention, target_id is the mentioned account's own id.
	const ownerId = field === 'mentions' ? targetId : threadsId(rootPost?.owner_id);
	if (!ownerId || !mediaId || !text || !username) {
		log.warn('threads_event_skipped_missing_fields', { field, keys: Object.keys(value) });
		return [];
	}

	// Echo guard: our own public replies come back through the replies webhook.
	// The payload carries no author id, only a username, so a reply written by
	// the username that owns the root post is ours.
	if (field === 'replies' && str(rootPost?.username) === username) return [];

	return [
		{
			channel: 'threads',
			externalId: ownerId,
			from: { name: username, externalUserId: username },
			text,
			threadRef: `${COMMENT_THREAD_PREFIX}${mediaId}`,
			surface: 'comment',
			// The reply's own media id. Meta redelivers this webhook (sometimes twice at
			// once); with no id here nothing downstream could tell the second delivery
			// from a new comment, so each one became a message of its own.
			externalMessageId: field === 'mentions' ? `mention-${mediaId}` : mediaId,
			...postOf({ id: str(rootPost?.id) ?? mediaId, url: str(value.permalink), mediaType: str(value.media_type) }),
		},
	];
}

/** POST to the Threads Graph API and throw on failure; returns the parsed body. */
async function threadsPost(path: string, params: Record<string, string>): Promise<Record<string, unknown>> {
	const res = await fetch(`${THREADS_API}${path}`, {
		method: 'POST',
		headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
		body: new URLSearchParams(params).toString(),
	});
	const body = await res.text();
	if (!res.ok) {
		throw new Error(`Threads ${path} failed: HTTP ${res.status} ${body.slice(0, 300)}`);
	}
	try {
		const parsed: unknown = JSON.parse(body);
		return isRecord(parsed) ? parsed : {};
	} catch {
		return {};
	}
}

const threadsProvider: ChannelProvider = {
	parseInbound(body) {
		if (!isRecord(body)) return null;
		const targetId = str(body.target_id) ?? (typeof body.target_id === 'number' ? String(body.target_id) : null);
		// `values` is a single { field, value }; accept an array defensively.
		const entries = Array.isArray(body.values) ? body.values : [body.values];
		const out: NormalizedInbound[] = [];
		for (const entry of entries) {
			if (!isRecord(entry) || !isRecord(entry.value)) continue;
			const field = str(entry.field) ?? '';
			// Only replies and mentions are something to answer; ack the rest.
			if (field !== 'replies' && field !== 'mentions') continue;
			out.push(...parseThreadsValue(field, entry.value, targetId));
		}
		return out;
	},
	sendReply: makeSendReply(
		'threads',
		(c) => Boolean(str(c.accessToken)),
		async (connection, c, to, text) => {
			// credentials = { accessToken } — a Nango row's 60-day token, re-mirrored
			// into Vault by /api/cron/refresh-channel-tokens.
			if (!to.startsWith(COMMENT_THREAD_PREFIX)) {
				throw new Error(`Threads has no DMs; expected a comment address, got: ${to}`);
			}
			const accessToken = str(c.accessToken) ?? '';
			const replyToId = to.slice(COMMENT_THREAD_PREFIX.length);
			const userId = connection.externalId;
			const replyText = text.length > THREADS_TEXT_LIMIT ? `${text.slice(0, THREADS_TEXT_LIMIT - 1)}…` : text;

			// Two steps: create a reply container, then publish it.
			const container = await threadsPost(`/${userId}/threads`, {
				media_type: 'TEXT',
				text: replyText,
				reply_to_id: replyToId,
				access_token: accessToken,
			});
			const creationId = str(container.id);
			if (!creationId) throw new Error('Threads reply container came back without an id');
			await threadsPost(`/${userId}/threads_publish`, { creation_id: creationId, access_token: accessToken });
		},
	),
};

/**
 * Provider registry keyed by the /channels/:provider route segment / channel
 * name. The webhook route and outbound delivery both look providers up here.
 */
export const CHANNEL_PROVIDERS: Record<string, ChannelProvider> = {
	whatsapp: whatsappProvider(),
	instagram: metaProvider('instagram'),
	facebook: metaProvider('facebook'),
	messenger: metaProvider('messenger'),
	sms: twilioProvider('sms'),
	voice: twilioProvider('voice'),
	telegram: telegramProvider,
	line: lineProvider,
	twitter: twitterProvider,
	tiktok: tiktokProvider,
	threads: threadsProvider,
	youtube: youtubeProvider,
	email: emailProvider,
};
