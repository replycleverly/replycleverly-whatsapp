import { timingSafeEqual, verifyHmacSha1Base64, verifyHmacSha256Base64, verifyHmacSha256Hex } from './hmac';
import { createLogger } from './logger';

const log = createLogger('channel_signature');

/**
 * Inbound webhook signature verification for the non-Meta channels.
 *
 * Meta channels (whatsapp/instagram/facebook/messenger) are verified separately
 * with X-Hub-Signature-256 in routes/channel-webhook.ts. This module covers the
 * rest of CHANNEL_PROVIDERS, each with its provider-specific scheme:
 *
 *  - sms / voice (Twilio) : X-Twilio-Signature — base64 HMAC-SHA1 of
 *      (request URL + alphabetically-sorted POST params), keyed with the auth
 *      token. https://www.twilio.com/docs/usage/security#validating-requests
 *  - line                 : X-Line-Signature — base64 HMAC-SHA256 of the raw
 *      body, keyed with the LINE channel secret.
 *      https://developers.line.biz/en/reference/messaging-api/#signature-validation
 *  - twitter              : X-Twitter-Webhooks-Signature — "sha256=" + base64
 *      HMAC-SHA256 of the raw body, keyed with the app's consumer (API) secret.
 *  - telegram             : X-Telegram-Bot-Api-Secret-Token — a shared token
 *      echoed back verbatim (Telegram does not sign the body); compared
 *      constant-time. https://core.telegram.org/bots/api#setwebhook
 *  - tiktok               : TikTok-Signature "t=<ts>,s=<hex hmac>" — HMAC-SHA256
 *      of "<t>.<raw body>", keyed with the app's client secret.
 *      https://developers.tiktok.com/doc/webhooks-verification
 *  - email                : generic shared secret (X-Webhook-Secret header or
 *      ?secret= query param) — inbound-parse ESPs have no common signature.
 *
 * Each strategy returns:
 *   true   — signature present and valid,
 *   false  — signature present but invalid (or missing when a secret is set),
 *   null   — no verification secret configured on the connection, so the caller
 *            should accept-and-warn (mirrors the Meta fail-open, keeping newly
 *            connected accounts working until their secret is saved).
 */

export type SignatureContext = {
	/** Exact raw request body (never re-serialized — signatures are byte-exact). */
	rawBody: string;
	headers: Headers;
	/** Full request URL — Twilio signs the URL it was configured to call. */
	url: URL;
};

type Credentials = Record<string, unknown>;

/** Channels this module verifies. Meta channels are handled by the route. */
export const NON_META_SIGNED_PROVIDERS = new Set(['sms', 'voice', 'line', 'twitter', 'telegram', 'tiktok', 'email']);

function cred(credentials: Credentials, key: string): string | null {
	const value = credentials[key];
	return typeof value === 'string' && value.length > 0 ? value : null;
}

/**
 * Twilio: base64 HMAC-SHA1 over the request URL followed by each POST param's
 * name and value, sorted alphabetically by name. Parsed fresh from the raw body
 * so duplicate keys and ordering match Twilio's own construction.
 */
async function verifyTwilio(credentials: Credentials, ctx: SignatureContext): Promise<boolean | null> {
	const authToken = cred(credentials, 'authToken');
	if (!authToken) return null;

	const signature = ctx.headers.get('X-Twilio-Signature');
	if (!signature) return false;

	const params = [...new URLSearchParams(ctx.rawBody).entries()].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
	let data = ctx.url.toString();
	for (const [name, value] of params) data += name + value;

	return verifyHmacSha1Base64(authToken, data, signature);
}

/** LINE: base64 HMAC-SHA256 of the raw body keyed with the channel secret. */
async function verifyLine(credentials: Credentials, ctx: SignatureContext): Promise<boolean | null> {
	const channelSecret = cred(credentials, 'channelSecret');
	if (!channelSecret) return null;

	const signature = ctx.headers.get('X-Line-Signature');
	if (!signature) return false;

	return verifyHmacSha256Base64(channelSecret, ctx.rawBody, signature);
}

/**
 * Twitter / X Account Activity: "sha256=" + base64 HMAC-SHA256 of the raw body,
 * keyed with the app's consumer (API) secret.
 */
async function verifyTwitter(credentials: Credentials, ctx: SignatureContext): Promise<boolean | null> {
	const consumerSecret = cred(credentials, 'apiSecret') ?? cred(credentials, 'consumerSecret');
	if (!consumerSecret) return null;

	const header = ctx.headers.get('X-Twitter-Webhooks-Signature');
	if (!header || !header.startsWith('sha256=')) return false;

	return verifyHmacSha256Base64(consumerSecret, ctx.rawBody, header.slice('sha256='.length));
}

/**
 * Telegram (a customer's own bot): the secret_token set via setWebhook is
 * echoed in X-Telegram-Bot-Api-Secret-Token. Telegram does not sign the body,
 * so this is a constant-time equality check against the stored token.
 *
 * Fails CLOSED when no secret is stored: the dashboard generates the secret and
 * registers the webhook in the same step (lib/channels/telegram/own-bot.ts), so
 * a row without one is broken, never "not configured yet". The shared business
 * bot is verified earlier, in routes/telegram-business-webhook.ts.
 */
async function verifyTelegram(credentials: Credentials, ctx: SignatureContext): Promise<boolean | null> {
	const webhookSecret = cred(credentials, 'webhookSecret');
	if (!webhookSecret) return false;

	const token = ctx.headers.get('X-Telegram-Bot-Api-Secret-Token');
	if (!token) return false;

	return timingSafeEqual(token, webhookSecret);
}

/**
 * Email (generic inbound-parse ESP): no common signature scheme, so guard with
 * a shared secret the tenant sets on their forwarder — via an X-Webhook-Secret
 * header or a ?secret= query param — compared constant-time.
 */
async function verifyEmail(credentials: Credentials, ctx: SignatureContext): Promise<boolean | null> {
	const webhookSecret = cred(credentials, 'webhookSecret');
	if (!webhookSecret) return null;

	const provided = ctx.headers.get('X-Webhook-Secret') ?? ctx.url.searchParams.get('secret');
	if (!provided) return false;

	return timingSafeEqual(provided, webhookSecret);
}

/**
 * TikTok: TikTok-Signature header "t=<unix ts>,s=<hex signature>", where the
 * signature is HMAC-SHA256 of "<t>.<raw body>" keyed with the app's client
 * secret. Deliveries older than 5 minutes are rejected (replay guard).
 */
async function verifyTikTok(credentials: Credentials, ctx: SignatureContext): Promise<boolean | null> {
	const clientSecret = cred(credentials, 'clientSecret');
	if (!clientSecret) return null;

	const header = ctx.headers.get('TikTok-Signature');
	if (!header) return false;

	const parts = new Map(
		header.split(',').map((part) => {
			const eq = part.indexOf('=');
			return [part.slice(0, eq).trim(), part.slice(eq + 1).trim()] as const;
		}),
	);
	const timestamp = parts.get('t');
	const signature = parts.get('s');
	if (!timestamp || !signature) return false;

	const ageSeconds = Math.abs(Date.now() / 1000 - Number(timestamp));
	if (!Number.isFinite(ageSeconds) || ageSeconds > 300) return false;

	return verifyHmacSha256Hex(clientSecret, `${timestamp}.${ctx.rawBody}`, signature);
}

const STRATEGIES: Record<string, (credentials: Credentials, ctx: SignatureContext) => Promise<boolean | null>> = {
	sms: verifyTwilio,
	voice: verifyTwilio,
	line: verifyLine,
	twitter: verifyTwitter,
	telegram: verifyTelegram,
	tiktok: verifyTikTok,
	email: verifyEmail,
};

/**
 * Verify an inbound webhook for a non-Meta provider against one connection's
 * credentials. Returns true/false when a secret is configured, or null to
 * signal "no secret configured — accept-and-warn". Never throws.
 */
export async function verifyChannelSignature(
	provider: string,
	credentials: Credentials,
	ctx: SignatureContext,
): Promise<boolean | null> {
	const strategy = STRATEGIES[provider];
	if (!strategy) return null;
	try {
		return await strategy(credentials, ctx);
	} catch (error) {
		log.error('signature_verification_errored_for', { provider, error });
		return false;
	}
}
