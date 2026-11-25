import type { ChannelConnection } from '../lib/types/channel.types';
import { getChannelConnection, getChannelConnectionsByChannel } from './channel-connections';
import { createLogger } from './logger';
import { verifyMetaSignature } from './meta-signature';
import { RC_API_KEY_HEADER } from './rc-api-key';
import { extractCampaignItems } from './wa-campaign-extract';

const log = createLogger('wa_campaign_events');

const POST_TIMEOUT_MS = 8_000;

/**
 * Forward the WhatsApp events WhatsApp Campaigns needs - delivery statuses,
 * customer replies / button taps (STOP opt-out, reply attribution) and template
 * review results - to the dashboard (POST /api/internal/whatsapp-campaigns/event).
 *
 * This runs ALONGSIDE the normal inbound pipeline and never changes it: it is
 * fire-and-forget (ctx.waitUntil), never throws, and a failure only logs. The
 * dashboard handler is idempotent, so Meta's retries are safe.
 *
 * Authentication: every event is forwarded only after Meta's X-Hub-Signature-256
 * has been checked against the App Secret that belongs to the connection the
 * event is for - the tenant's own (manual) or ours (meta_embedded, META_APP_SECRET).
 * A connection with no usable secret is NOT forwarded. Dualhook rows are signed
 * with Dualhook's secret (not verifiable here) and are authenticated by the
 * per-team URL token instead, exactly as the inbound pipeline does.
 */

function credentialString(connection: ChannelConnection, key: string): string | null {
	const v = connection.credentials[key];
	return typeof v === 'string' && v.length > 0 ? v : null;
}

function safeEqualStr(a: string, b: string): boolean {
	if (a.length !== b.length) return false;
	let r = 0;
	for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i);
	return r === 0;
}

async function isAuthentic(env: Env, connection: ChannelConnection, request: Request, raw: string): Promise<boolean> {
	if (connection.authProvider === 'dualhook') {
		const expected = credentialString(connection, 'urlToken');
		const provided = new URL(request.url).searchParams.get('dht');
		return !!expected && !!provided && safeEqualStr(expected, provided);
	}
	const secret = credentialString(connection, 'appSecret') ?? (connection.authProvider === 'meta_embedded' ? (env.META_APP_SECRET ?? null) : null);
	if (!secret) return false;
	return verifyMetaSignature(secret, raw, request.headers.get('X-Hub-Signature-256'));
}

async function post(env: Env, event: Record<string, unknown>): Promise<void> {
	const baseUrl = env.APP_BASE_URL?.trim().replace(/\/+$/, '');
	const apiKey = env.RC_API_KEY?.trim();
	if (!baseUrl || !apiKey) {
		log.warn('campaign_events_not_configured', { hasBaseUrl: !!baseUrl, hasApiKey: !!apiKey });
		return;
	}
	const headers: Record<string, string> = { 'Content-Type': 'application/json', [RC_API_KEY_HEADER]: apiKey };
	const bypass = env.VERCEL_PROTECTION_BYPASS?.trim();
	if (bypass) {
		headers['x-vercel-protection-bypass'] = bypass;
		headers['x-vercel-set-bypass-cookie'] = 'false';
	}
	for (let attempt = 1; attempt <= 2; attempt++) {
		try {
			const res = await fetch(`${baseUrl}/api/internal/whatsapp-campaigns/event`, {
				method: 'POST',
				headers,
				body: JSON.stringify(event),
				signal: AbortSignal.timeout(POST_TIMEOUT_MS),
			});
			if (res.ok) return;
			log.warn('campaign_event_post_rejected', { httpStatus: res.status, type: event.type, attempt });
			if (res.status < 500) return; // 4xx will not improve on retry
		} catch (error) {
			log.warn('campaign_event_post_failed', { type: event.type, attempt, error });
		}
	}
}

export async function forwardWhatsAppCampaignEvents(env: Env, request: Request, raw: string, body: unknown): Promise<void> {
	try {
		const items = extractCampaignItems(body);
		if (items.length === 0) return;

		let templateConnections: ChannelConnection[] | null = null;
		const verifiedPhone = new Map<string, boolean>();

		for (const item of items) {
			if (item.kind === 'phone') {
				let ok = verifiedPhone.get(item.phoneNumberId);
				if (ok === undefined) {
					const connection = await getChannelConnection(env, 'whatsapp', item.phoneNumberId);
					ok = !!connection && (await isAuthentic(env, connection, request, raw));
					verifiedPhone.set(item.phoneNumberId, ok);
					if (!ok) log.warn('campaign_events_dropped_unverified', { phoneNumberId: item.phoneNumberId });
				}
				if (!ok) continue;
				if (item.statuses.length > 0) {
					await post(env, { type: 'statuses', phoneNumberId: item.phoneNumberId, statuses: item.statuses });
				}
				for (const message of item.messages) {
					await post(env, { type: 'inbound', phoneNumberId: item.phoneNumberId, message });
				}
			} else {
				templateConnections ??= await getChannelConnectionsByChannel(env, 'whatsapp');
				const connection = templateConnections.find((c) => c.wabaId === item.wabaId);
				if (!connection || !(await isAuthentic(env, connection, request, raw))) {
					log.warn('campaign_template_event_dropped_unverified', { wabaId: item.wabaId });
					continue;
				}
				await post(env, { type: 'template_status', wabaId: item.wabaId, value: item.value });
			}
		}
	} catch (error) {
		log.error('forward_campaign_events_failed', { error });
	}
}
