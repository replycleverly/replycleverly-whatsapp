import type { ChannelConnection, ChannelProvider, NormalizedInbound } from '../lib/types/channel.types';
import { createLogger } from './logger';

const log = createLogger('whatsapp_transports');

/**
 * The WhatsApp transport boundary.
 *
 * A WhatsApp `channel_connections` row says which transport carries its
 * traffic in `provider` ('meta_cloud' | 'getgabs' | 'rc_whatsapp'). Everything
 * provider-specific — how an inbound webhook is authenticated and parsed, how a
 * reply is sent — lives behind this file, so the webhook route and the shared
 * `whatsapp` ChannelProvider only ever ask "which transport?" once.
 *
 * Moving a customer from GetGabs to our own service is then: add a transport
 * here, flip that customer's `provider` (admin app), point the webhook at the
 * same team URL. No other customer and no other file changes.
 *
 * GetGabs specifics (the connection's Vault secret holds the team-level `apiKey`,
 *  provisioned by the admin app):
 *  - inbound: GetGabs POSTs to /channels/whatsapp/<teamId>/whatsapp-integration/send-message.
 *    Authenticated by source IP alone — the sender must be in GETGABS_WEBHOOK_IPS.
 *  - outbound: session message through GetGabs' API with the account's apiKey.
 */

export type WhatsAppProvider = 'meta_cloud' | 'getgabs' | 'rc_whatsapp';

export function isGetgabsConnection(connection: ChannelConnection | null): connection is ChannelConnection {
	return connection?.channel === 'whatsapp' && connection.provider === 'getgabs';
}

function credentialString(connection: ChannelConnection, key: string): string | null {
	const value = connection.credentials[key];
	return typeof value === 'string' && value.length > 0 ? value : null;
}

function isRecord(v: unknown): v is Record<string, unknown> {
	return !!v && typeof v === 'object' && !Array.isArray(v);
}

function str(v: unknown): string | null {
	return typeof v === 'string' && v.length > 0 ? v : null;
}

/* ───────────────────────── GetGabs: inbound auth ───────────────────────── */

/** Parse GETGABS_WEBHOOK_IPS (comma/space separated). */
export function parseAllowedIps(raw: string | undefined): string[] {
	return (raw ?? '')
		.split(/[\s,]+/)
		.map((ip) => ip.trim().toLowerCase())
		.filter((ip) => ip.length > 0);
}

export type GetgabsAuthResult = { ok: true } | { ok: false; reason: 'no_ip_allowlist' | 'ip_not_allowed' };

/**
 * Authenticate a GetGabs delivery by source IP. Fails CLOSED: with no
 * GETGABS_WEBHOOK_IPS configured every delivery is rejected, and a request is
 * accepted only when CF-Connecting-IP (set by Cloudflare, not spoofable by the
 * sender) is in the list. GetGabs signs nothing we rely on, so this is the only
 * check — keep the list exact and review it when GetGabs changes its egress.
 */
export function verifyGetgabsWebhook(env: Env, request: Request): GetgabsAuthResult {
	// A wrangler `vars` entry (see wrangler.jsonc); not in the generated Env type.
	const allowed = parseAllowedIps((env as { GETGABS_WEBHOOK_IPS?: string }).GETGABS_WEBHOOK_IPS);
	if (allowed.length === 0) return { ok: false, reason: 'no_ip_allowlist' };
	const ip = (request.headers.get('CF-Connecting-IP') ?? '').trim().toLowerCase();
	return ip && allowed.includes(ip) ? { ok: true } : { ok: false, reason: 'ip_not_allowed' };
}

/* ───────────────────────── GetGabs: inbound parse ───────────────────────── */

const PLACEHOLDERS: Record<string, string> = {
	image: '[Sent a photo]',
	video: '[Sent a video]',
	audio: '[Sent a voice message]',
	document: '[Sent a file]',
	sticker: '[Sent a sticker]',
	location: '[Shared a location]',
};

/** Words shown for a non-text message that arrived without a caption. */
function placeholderFor(type: string): string {
	return type === 'text' ? '' : (PLACEHOLDERS[type] ?? '[Sent an attachment]');
}

/**
 * GetGabs delivery → NormalizedInbound[]. Payload (documented):
 * { profile_name, profile_wa_id, message_from, message_id, message_text,
 *   message_type, referral_source_* } — the variant seen in production instead
 * carries { customerName, wa_id, phone_number, direction: "inbound",
 * status: "success", … }. Only customer-to-business messages are ingested; our
 * own echoes and delivery receipts return [].
 *
 * The payload names no business number, so `externalId` is the connection's
 * own (it was resolved from the team in the URL), and the customer's WhatsApp
 * number is both the sender and the thread/reply address.
 */
export function parseGetgabsInbound(body: unknown, connection: ChannelConnection): NormalizedInbound[] {
	if (!isRecord(body)) return [];
	const direction = str(body.direction);
	if (direction && direction !== 'inbound') return [];
	// A bare `status` (no direction) is a delivery receipt. On an explicit inbound
	// message GetGabs sets `status: "success"` too, so it only counts as a receipt
	// when the message is not marked inbound.
	if (direction !== 'inbound' && str(body.status)) return [];

	const phone = str(body.profile_wa_id) ?? str(body.wa_id) ?? str(body.message_from);
	if (!phone) return [];
	const type = (str(body.message_type) ?? 'text').toLowerCase();
	const text = str(body.message_text) ?? placeholderFor(type);
	if (!text) return [];

	const messageId = str(body.message_id);
	return [
		{
			channel: 'whatsapp',
			externalId: connection.externalId,
			from: {
				name: str(body.profile_name) ?? str(body.customerName),
				phone,
				externalUserId: phone,
			},
			text,
			threadRef: phone,
			...(messageId ? { externalMessageId: messageId } : {}),
		},
	];
}

/**
 * Why parseGetgabsInbound returned nothing, for the `getgabs_webhook_ignored`
 * log. Mirrors its checks in the same order — keep the two in sync. Returns a
 * short reason plus the fields that decided it (values of the enum-like fields
 * only, never message text or phone numbers).
 */
export function explainGetgabsIgnored(body: unknown): { reason: string; keys?: string[]; direction?: string | null; payloadStatus?: string | null; messageType?: string | null } {
	if (!isRecord(body)) return { reason: 'body_not_object' };
	const base = { keys: Object.keys(body), direction: str(body.direction), payloadStatus: str(body.status), messageType: str(body.message_type) };
	if (base.direction && base.direction !== 'inbound') return { reason: 'direction_not_inbound', ...base };
	if (base.direction !== 'inbound' && base.payloadStatus) return { reason: 'status_event', ...base };
	if (!(str(body.profile_wa_id) ?? str(body.wa_id) ?? str(body.message_from))) return { reason: 'no_sender_phone', ...base };
	return { reason: 'no_message_text', ...base };
}

/* ───────────────────────── GetGabs: outbound ───────────────────────── */

const GETGABS_DEFAULT_BASE = 'https://app.getgabs.com';

/**
 * Send a session (free-form) message through GetGabs.
 *
 * `POST {base}/sendservicemessages/sendmessages` — the body is the WhatsApp Cloud
 * API text-message shape plus GetGabs' `api_key`, per their cURL example:
 * { to, text: { body, preview_url }, type: "text", recipient_type: "individual",
 *   messaging_product: "whatsapp", api_key }. `to` is the customer's number with
 * country code (the `wa_id` we stored as the thread address).
 *
 * A non-2xx throws, so the withWhatsAppTransports wrapper logs
 * `send_reply_failed_for`. A 2xx is logged with its status and a short preview
 * of the response, because GetGabs may answer 200 with an error in the body.
 * Never log the request body: it holds the api key.
 */
async function sendGetgabsReply(connection: ChannelConnection, to: string, text: string): Promise<void> {
	const apiKey = credentialString(connection, 'apiKey');
	if (!apiKey) {
		log.warn('getgabs_send_not_configured', { teamId: connection.teamId });
		return;
	}
	const base = (credentialString(connection, 'apiBase') ?? GETGABS_DEFAULT_BASE).replace(/\/$/, '');
	const res = await fetch(`${base}/sendservicemessages/sendmessages`, {
		method: 'POST',
		headers: { 'Content-Type': 'application/json' },
		body: JSON.stringify({
			to,
			text: { body: text, preview_url: true },
			type: 'text',
			recipient_type: 'individual',
			messaging_product: 'whatsapp',
			api_key: apiKey,
		}),
	});
	const preview = (await res.text().catch(() => '')).slice(0, 300);
	if (!res.ok) {
		throw new Error(`GetGabs send failed: HTTP ${res.status} ${preview}`);
	}
	log.info('getgabs_reply_sent', { status: 'success', httpStatus: res.status, response: preview, teamId: connection.teamId, to });
}

/**
 * The shared `whatsapp` sendReply: route by the connection's transport, falling
 * back to the Meta Cloud sender for 'meta_cloud' and for rows that predate the
 * column. Wraps the transport so one failure is logged and never thrown.
 */
export function withWhatsAppTransports(metaSend: ChannelProvider['sendReply']): ChannelProvider['sendReply'] {
	return async (connection, to, text) => {
		if (isGetgabsConnection(connection)) {
			try {
				await sendGetgabsReply(connection, to, text);
			} catch (error) {
				log.error('send_reply_failed_for', { channel: 'whatsapp', provider: 'getgabs', error });
			}
			return;
		}
		await metaSend(connection, to, text);
	};
}
