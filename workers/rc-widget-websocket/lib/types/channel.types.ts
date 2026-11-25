/**
 * Types for inbound messaging channels (WhatsApp, Instagram, Facebook, SMS,
 * Telegram, LINE, Twitter, TikTok, email) ingested via the /channels/:provider
 * webhook. Instagram/Facebook cover DMs, comments, story mentions, and story
 * replies; comment threads carry a "comment:<id>" threadRef/reply address.
 */

/**
 * The post a comment is on, or the story a reaction is to. Whatever the webhook
 * carries is stored with the conversation (metadata.post); the provider may add
 * the rest (permalink, caption, preview) with a Graph lookup. All optional.
 */
export type InboundPost = {
	id?: string | null;
	url?: string | null;
	caption?: string | null;
	/** Provider media type: IMAGE | VIDEO | CAROUSEL_ALBUM | REELS | STORY … */
	mediaType?: string | null;
	thumbnailUrl?: string | null;
};

/** A provider-agnostic, normalized inbound message ready for ingestion. */
export type NormalizedInbound = {
	/** Logical channel, e.g. "whatsapp" | "telegram" | "email" | "sms" ... */
	channel: string;
	/**
	 * The provider account id this message was sent TO (our business account):
	 * a WhatsApp phone_number_id, a Twilio "To" number, a Facebook page id, an
	 * inbound email address, etc. Used to route to the owning team.
	 */
	externalId: string;
	/**
	 * WhatsApp only: the WABA id the delivery came from (Meta entry[].id). Used
	 * to validate `dualhook` inbound (where Meta's signature is not verifiable —
	 * see routes/channel-webhook.ts) by matching it against the connection's
	 * stored waba_id. Null for channels/rows that don't carry one.
	 */
	wabaId?: string | null;
	from: {
		name?: string | null;
		email?: string | null;
		phone?: string | null;
		/** The provider's id for the sender (sender psid, telegram chat id, ...). */
		externalUserId?: string | null;
	};
	text: string;
	/**
	 * A stable thread/conversation reference within the channel (sender id, chat
	 * id, email thread id, ...). Used to reuse an existing open conversation and
	 * as the outbound "to" address for replies.
	 */
	threadRef?: string | null;
	/**
	 * Set for a public social post (a comment, or a story reply/mention) rather
	 * than a chat. Such a conversation is created with the AI off and marked so
	 * the dashboard lists it under "Comments & Stories" (utils/channel-surface.ts).
	 */
	surface?: 'comment' | 'story';
	/** What the comment is on / the story reacted to, when the webhook says. */
	post?: InboundPost;
	/**
	 * The provider's id for THIS message (comment id, DM mid, WhatsApp message
	 * id). Providers redeliver the same event, sometimes twice at once; the chat
	 * room drops a message whose id it has already taken.
	 */
	externalMessageId?: string;
};

/** A channel_connections row with credentials hydrated from Supabase Vault. */
export type ChannelConnection = {
	id: string;
	teamId: string;
	channel: string;
	externalId: string;
	/**
	 * How the row's credentials were obtained, and therefore WHOSE app talks to
	 * the provider and HOW inbound is verified (see routes/channel-webhook.ts):
	 *   'manual'        — tenant's own Meta app; verify with the row's own
	 *                     appSecret, fail closed if absent.
	 *   'nango'         — a platform app (ours, shared by every business) — IG,
	 *                     FB, TikTok. Signatures verify with appCredentials
	 *                     (Vault channel_app_<channel>) and fail closed without
	 *                     them; IG/FB's GET handshake uses META_VERIFY_TOKEN.
	 *   'meta_embedded' — our own Tech-Provider Meta app (WhatsApp); verify with
	 *                     META_APP_SECRET (the only remaining use of it).
	 *   'dualhook'      — WhatsApp onboarded via Dualhook; Meta signs with
	 *                     DUALHOOK's app secret (not verifiable by us), so verify
	 *                     the per-team override URL token + waba_id/phone match.
	 *   'telegram_business' — a Telegram account linked to our SHARED bot through
	 *                     Telegram Business. externalId = business_connection_id;
	 *                     the bot token and webhook secret are the platform's
	 *                     (appCredentials, Vault channel_app_telegram). Inbound is
	 *                     verified before any row lookup, in
	 *                     routes/telegram-business-webhook.ts.
	 */
	authProvider: 'manual' | 'nango' | 'dualhook' | 'meta_embedded' | 'telegram_business';
	/**
	 * WhatsApp only: the transport that carries this row's traffic
	 * (channel_connections.provider) — 'meta_cloud' (tenant's own Meta app),
	 * 'getgabs' (staff-onboarded) or 'rc_whatsapp' (our own service, future).
	 * null for every other channel. Orthogonal to authProvider; the webhook route
	 * and sendReply dispatch on it (utils/whatsapp-transports.ts), nothing else.
	 */
	provider: string | null;
	/** WhatsApp Business Account id (dualhook/meta_embedded rows). Used to validate dualhook inbound. */
	wabaId?: string | null;
	/** channel_connections.created_at (ISO). The YouTube poller never ingests comments older than this. */
	createdAt?: string | null;
	credentials: Record<string, unknown>;
	/**
	 * Nango and telegram_business rows only: the PLATFORM app's credentials for
	 * this channel (Vault `channel_app_<channel>` — `{ clientSecret,
	 * webhookSecret? }` for a Nango app, `{ botToken, webhookSecret, botId,
	 * botUsername }` for the Telegram bot). {} for every other row, or when not
	 * set up yet.
	 */
	appCredentials: Record<string, unknown>;
	/**
	 * The row's non-secret jsonb (audit stamps, Nango auth errors, and for a
	 * telegram_business row `telegram: { userId, userChatId, canReply }`). {}
	 * when absent.
	 */
	metadata: Record<string, unknown>;
};

/**
 * Outbound address of a channel conversation, persisted in ChatRoom DO storage
 * at ingest so agent/bot/system replies can be pushed back out to the provider.
 */
export type ChannelMeta = {
	channel: string;
	externalId: string;
	/** Provider address for replies (threadRef: sender psid, chat id, phone, ...). */
	to: string;
};

/** Per-channel provider adapter (verify handshake, inbound parse, outbound send). */
export type ChannelProvider = {
	verify?(searchParams: URLSearchParams, env: Env): string | null;
	parseInbound(body: unknown, headers: Headers, searchParams: URLSearchParams): NormalizedInbound[] | null;
	sendReply(connection: ChannelConnection, to: string, text: string): Promise<void>;
	/**
	 * Optional: fill in what the webhook didn't carry (Meta sends only the
	 * sender's numeric id, not their name). Called once per new contact, before
	 * intake; must never throw — return the message unchanged on any failure.
	 */
	enrichInbound?(connection: ChannelConnection, msg: NormalizedInbound): Promise<NormalizedInbound>;
	/**
	 * Optional: look up a post's permalink, caption and preview. Called once, when
	 * a comment conversation is created; returns null on any failure (never
	 * throws) — the conversation keeps whatever the webhook carried.
	 */
	fetchPost?(connection: ChannelConnection, post: InboundPost): Promise<InboundPost | null>;
};
