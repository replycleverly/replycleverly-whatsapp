import { CHANNEL_PROVIDERS } from '../utils/channel-providers';
import { getActiveChannelConnection, getChannelConnection, getChannelConnectionsByChannel, getTeamVerifyToken } from '../utils/channel-connections';
import { processInboundMessage } from '../utils/channel-ingest';
import { forwardWhatsAppCampaignEvents } from '../utils/wa-campaign-events';
import { verifyMetaSignature } from '../utils/meta-signature';
import { NON_META_SIGNED_PROVIDERS, verifyChannelSignature } from '../utils/channel-signature';
import { hmacSha256Base64 } from '../utils/hmac';
import { explainGetgabsIgnored, isGetgabsConnection, parseGetgabsInbound, verifyGetgabsWebhook } from '../utils/whatsapp-transports';
import { handleTelegramBusinessWebhook } from './telegram-business-webhook';
import type { ChannelConnection, NormalizedInbound } from '../lib/types/channel.types';
import { createLogger } from '../utils/logger';

const log = createLogger('channel_webhook');

/** Providers whose payloads Meta signs with X-Hub-Signature-256. */
const META_SIGNED_PROVIDERS = new Set(['whatsapp', 'instagram', 'facebook', 'messenger', 'threads']);

/**
 * Meta channels that CAN be connected through the platform's own Meta app
 * (Nango OAuth), where a platform-level verify token is legitimate for the GET
 * handshake below. (Their per-delivery SIGNATURE uses the platform app secret
 * from Vault, not an env var — see the POST verification.)
 * WhatsApp is deliberately absent: every WhatsApp connection is the tenant's
 * own Cloud API app, so its webhooks can only ever be verified with that
 * tenant's own credentials from Vault.
 *
 * Keep in sync with the providers whose integration_providers.auth_mode is
 * 'nango' (dashboard: lib/channels/nango.ts). The worker cannot read that
 * catalog on the webhook hot path, so this stays a local list — widen it when
 * a new channel is switched to platform-app OAuth.
 */
const PLATFORM_APP_PROVIDERS = new Set(['instagram', 'facebook', 'messenger', 'threads', 'whatsapp']);

/**
 * TEMPORARY — remove once the platform Meta app's webhook callbacks point at
 * production. While the app is in Meta review its Instagram, Facebook and
 * Threads callbacks are registered on the staging host, so the staging worker
 * relays every delivery for these channels to META_WEBHOOK_FORWARD_URL
 * (production) as well as handling it itself. Each side only processes the
 * accounts it holds a connection for, so the two never double-handle a
 * message. WhatsApp is deliberately absent. The var is set on the staging
 * deploy only; empty everywhere else turns this off.
 */
const FORWARD_PROVIDERS = new Set(['instagram', 'facebook', 'threads']);
const FORWARDED_HEADER = 'X-RC-Forwarded';
const FORWARD_TIMEOUT_MS = 5_000;
/** Headers Meta's signature check needs; the body is relayed byte-for-byte. */
const FORWARD_HEADERS = ['Content-Type', 'X-Hub-Signature-256', 'X-Hub-Signature'];

/**
 * Relay a Meta delivery to the configured production host. Returns a 503 for
 * Meta when production failed (5xx / network / timeout) so Meta retries the
 * delivery; null means carry on handling it here. Never throws.
 */
async function forwardMetaWebhook(request: Request, raw: string, env: Env, provider: string): Promise<Response | null> {
	const base = env.META_WEBHOOK_FORWARD_URL?.trim().replace(/\/+$/, '');
	if (!base || !FORWARD_PROVIDERS.has(provider) || request.headers.has(FORWARDED_HEADER)) return null;

	const headers = new Headers({ [FORWARDED_HEADER]: '1' });
	for (const name of FORWARD_HEADERS) {
		const value = request.headers.get(name);
		if (value) headers.set(name, value);
	}

	const startedAt = Date.now();
	try {
		// Always the unscoped path: a staging team id means nothing in production,
		// which resolves the team from the account named in the payload.
		const res = await fetch(`${base}/channels/${provider}`, {
			method: 'POST',
			headers,
			body: raw,
			redirect: 'manual',
			signal: AbortSignal.timeout(FORWARD_TIMEOUT_MS),
		});
		const durationMs = Date.now() - startedAt;
		if (res.status >= 500) {
			log.error('meta_webhook_forwarded', { fn: 'forwardMetaWebhook', status: 'error', provider, httpStatus: res.status, durationMs });
			return new Response('Forward failed', { status: 503 });
		}
		log.info('meta_webhook_forwarded', { fn: 'forwardMetaWebhook', status: 'success', provider, httpStatus: res.status, durationMs });
		return null;
	} catch (error) {
		log.error('meta_webhook_forwarded', {
			fn: 'forwardMetaWebhook',
			status: 'error',
			provider,
			durationMs: Date.now() - startedAt,
			error,
		});
		return new Response('Forward failed', { status: 503 });
	}
}

const TEAM_ID_PATTERN =/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** A team-scoped path only exists for Meta channels, and its segment must be a team uuid. */
function isValidTeamScope(provider: string, teamId: string | undefined): boolean {
	return teamId === undefined || (META_SIGNED_PROVIDERS.has(provider) && TEAM_ID_PATTERN.test(teamId));
}

function credentialString(connection: ChannelConnection | null, key: string): string | null {
	const value = connection?.credentials[key];
	return typeof value === 'string' && value.length > 0 ? value : null;
}

/** Constant-time string compare (length is allowed to leak — tokens are fixed-width). */
function safeEqualStr(a: string, b: string): boolean {
	if (a.length !== b.length) return false;
	let r = 0;
	for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i);
	return r === 0;
}

/**
 * ONE dynamic webhook for every inbound messaging channel:
 *
 *   GET/POST https://<worker>/channels/<provider>
 *
 * where <provider> ∈ whatsapp | instagram | facebook | messenger | sms | voice
 * | telegram | line | twitter | email (the keys of CHANNEL_PROVIDERS).
 *
 * Meta channels also accept GET/POST https://<worker>/channels/<provider>/<teamId>.
 * That form names the business up front: the handshake is checked against that
 * team's own verify token only (never another tenant's), and an inbound
 * message is dropped unless the connection that owns its account belongs to
 * that team. The unscoped form stays for connections registered before it
 * existed.
 *
 * GET  → provider verification handshake (e.g. Meta hub.challenge).
 * POST → parse the inbound payload, resolve team/contact/conversation, then
 *        forward each message into the conversation's ChatRoom Durable Object
 *        (trusted via X-RC-API-KEY). The ChatRoom handles persistence, live
 *        dashboard WebSocket frames, assigned-agent routing, escalation, and
 *        the AI reply — and pushes outbound replies back to the provider.
 *
 * These endpoints ALWAYS return 200 — webhooks retry aggressively on non-2xx,
 * so we swallow errors and acknowledge instead.
 */

/** Provider verification handshake (Meta echoes hub.challenge as text/plain). */
export async function handleChannelVerify(provider: string, url: URL, env: Env, teamId?: string): Promise<Response> {
	if (!isValidTeamScope(provider, teamId)) return new Response('Not Found', { status: 404 });
	if (META_SIGNED_PROVIDERS.has(provider)) {
		return teamId ? await handleTeamMetaHandshake(provider, url, env, teamId) : await handleMetaHandshake(provider, url, env);
	}

	if (provider === 'twitter' && url.searchParams.has('crc_token')) {
		return await handleTwitterCrc(url, env);
	}

	const handler = CHANNEL_PROVIDERS[provider];
	try {
		const challenge = handler?.verify?.(url.searchParams, env);
		if (challenge != null) {
			return new Response(challenge, { status: 200, headers: { 'Content-Type': 'text/plain' } });
		}
	} catch (error) {
		log.error('verify_failed_for', { provider, error });
	}
	return new Response('OK', { status: 200 });
}

/**
 * Meta webhook GET handshake. Each team registers the webhook from their OWN
 * Meta app, so the expected hub.verify_token is a per-connection credential —
 * the handshake carries no payload to identify the connection, so the token is
 * accepted when it matches ANY active connection's verifyToken for this
 * channel. (That is inherently cross-tenant, but the handshake only proves URL
 * ownership; inbound messages are still routed and signature-checked per
 * connection.) The platform-level META_VERIFY_TOKEN is only in play for
 * channels registered from the platform's own Meta app: IG/FB/Threads, and
 * WhatsApp for rows onboarded through our Embedded Signup app. For WhatsApp it
 * is accepted IN ADDITION to any per-connection verifyToken (mixed mode); the
 * team-scoped URL below never uses it.
 * With nothing configured anywhere we accept-and-warn so the very first
 * webhook can be registered before its credentials are saved.
 */
async function handleMetaHandshake(provider: string, url: URL, env: Env): Promise<Response> {
	const mode = url.searchParams.get('hub.mode');
	const verifyToken = url.searchParams.get('hub.verify_token');
	const challenge = url.searchParams.get('hub.challenge');
	if (mode !== 'subscribe' || !verifyToken || !challenge) {
		// Health probes / scanners — just ACK.
		return new Response('OK', { status: 200 });
	}

	const connections = await getChannelConnectionsByChannel(env, provider);
	const platformToken = PLATFORM_APP_PROVIDERS.has(provider) ? env.META_VERIFY_TOKEN : null;
	const expectedTokens = [platformToken, ...connections.map((c) => credentialString(c, 'verifyToken'))].filter(
		(token): token is string => typeof token === 'string' && token.length > 0,
	);

	if (expectedTokens.length === 0) {
		log.warn('no_verify_token_configured_accepting_unverified_meta_handshake', { provider });
		return new Response(challenge, { status: 200, headers: { 'Content-Type': 'text/plain' } });
	}

	if (expectedTokens.includes(verifyToken)) {
		return new Response(challenge, { status: 200, headers: { 'Content-Type': 'text/plain' } });
	}

	log.warn('rejected_webhook_handshake_hub_verify_token_mismatch', { provider });
	return new Response('Forbidden', { status: 403 });
}

/**
 * Team-scoped Meta handshake (`/channels/<provider>/<teamId>`). The URL names
 * the business, so the token is compared against THAT team's saved verify
 * token only. There is no accept-and-warn fallback here: a team that has not
 * saved a token yet is refused. The token is saved on its own from the
 * dashboard, so it can be pasted into Meta before any connection exists.
 */
async function handleTeamMetaHandshake(provider: string, url: URL, env: Env, teamId: string): Promise<Response> {
	const mode = url.searchParams.get('hub.mode');
	const verifyToken = url.searchParams.get('hub.verify_token');
	const challenge = url.searchParams.get('hub.challenge');
	if (mode !== 'subscribe' || !verifyToken || !challenge) {
		// Health probes / scanners — just ACK.
		return new Response('OK', { status: 200 });
	}

	// The business's own saved token comes first; a connection that predates it
	// may still carry one inside its credentials, so accept that too.
	const teamToken = await getTeamVerifyToken(env, teamId, provider);
	const connection = await getActiveChannelConnection(env, teamId, provider);
	const connectionToken = credentialString(connection, 'verifyToken');
	const expectedTokens = [teamToken, connectionToken].filter((token): token is string => token !== null);
	if (expectedTokens.some((expected) => safeEqualStr(expected, verifyToken))) {
		return new Response(challenge, { status: 200, headers: { 'Content-Type': 'text/plain' } });
	}

	log.warn('rejected_team_webhook_handshake', {
		provider,
		teamId,
		hasTeamToken: teamToken !== null,
		hasConnectionToken: connectionToken !== null,
	});
	return new Response('Forbidden', { status: 403 });
}

/**
 * Twitter / X Account Activity CRC (challenge-response check). Twitter GETs the
 * webhook with a crc_token and expects a response_token of "sha256=" + base64
 * HMAC-SHA256(consumerSecret, crc_token). The request carries no account id, so
 * — like the Meta handshake — we answer with the first connection that has a
 * consumer (API) secret configured.
 */
async function handleTwitterCrc(url: URL, env: Env): Promise<Response> {
	const crcToken = url.searchParams.get('crc_token');
	if (!crcToken) return new Response('OK', { status: 200 });

	const connections = await getChannelConnectionsByChannel(env, 'twitter');
	const secret = connections
		.map((c) => credentialString(c, 'apiSecret') ?? credentialString(c, 'consumerSecret'))
		.find((s): s is string => typeof s === 'string' && s.length > 0);

	if (!secret) {
		log.warn('no_twitter_api_secret_configured_cannot_answer_crc');
		return new Response('Forbidden', { status: 403 });
	}

	const responseToken = `sha256=${await hmacSha256Base64(secret, crcToken)}`;
	return Response.json({ response_token: responseToken });
}

/** Best-effort parse of a raw request body into something a parser can read. */
function parseRawBody(raw: string): unknown {
	if (!raw) return null;
	// Try JSON first.
	try {
		return JSON.parse(raw);
	} catch {
		// Fall back to form-encoded (Twilio, some ESPs).
		try {
			const params = new URLSearchParams(raw);
			const obj: Record<string, string> = {};
			for (const [k, v] of params.entries()) obj[k] = v;
			// If it parsed into at least one key it's likely form-encoded.
			if (Object.keys(obj).length > 0) return obj;
		} catch {
			/* ignore */
		}
		// Last resort: hand the raw string to the parser.
		return raw;
	}
}

/** POST /channels/:provider — parse, ingest, and ACK immediately. */
export async function handleChannelWebhook(
	request: Request,
	env: Env,
	ctx: ExecutionContext,
	provider: string,
	teamId?: string,
): Promise<Response> {
	if (!isValidTeamScope(provider, teamId)) return new Response('Not Found', { status: 404 });
	const handler = CHANNEL_PROVIDERS[provider];
	log.info('handler', { handler });
	if (!handler) {
		return Response.json({ ignored: true, reason: 'unknown_provider' });
	}

	// Telegram updates without a `bot` parameter come from our SHARED bot
	// (Telegram Business): verified against the platform secret and routed by
	// business_connection_id, not by the generic per-connection path below. A
	// customer's own bot always carries ?bot=<id> (set when it was connected).
	if (provider === 'telegram' && !new URL(request.url).searchParams.has('bot')) {
		return await handleTelegramBusinessWebhook(request, env, ctx);
	}

	// A WhatsApp number run through GetGabs is delivered to its own team URL with
	// a different payload and signature than Meta's, so it is told apart by the
	// connection's transport before anything Meta-shaped is attempted.
	if (provider === 'whatsapp' && teamId) {
		const connection = await getActiveChannelConnection(env, teamId, 'whatsapp');
		if (isGetgabsConnection(connection)) {
			return await handleGetgabsWebhook(request, env, ctx, connection);
		}
	}

	try {
		const raw = await request.text();
		const forwardFailure = await forwardMetaWebhook(request, raw, env, provider);
		if (forwardFailure) return forwardFailure;
		const body = parseRawBody(raw);
		const url = new URL(request.url);
		log.info('webhook_received', { url: url.toString(), body });

		// WhatsApp Campaigns: hand delivery statuses, customer replies (STOP opt-out,
		// button taps) and template review results to the dashboard. Runs beside the
		// inbox pipeline below, never instead of it: verified per connection,
		// fire-and-forget, and it cannot throw (utils/wa-campaign-events.ts).
		if (provider === 'whatsapp') {
			ctx.waitUntil(forwardWhatsAppCampaignEvents(env, request, raw, body));
		}

		let inbound: NormalizedInbound[] | null;
		try {
			inbound = handler.parseInbound(body, request.headers, url.searchParams);
		} catch (error) {
			log.error('parse_inbound_failed_for', { provider, error });
			return Response.json({ ok: true, ignored: true });
		}
		if (!inbound || inbound.length === 0) {
			return Response.json({ ok: true, ignored: true });
		}

		// Resolve the owning connection per provider account (one lookup per
		// unique externalId — payloads batch messages for the same asset).
		const connections = new Map<string, ChannelConnection | null>();
		for (const msg of inbound) {
			if (!connections.has(msg.externalId)) {
				connections.set(msg.externalId, await getChannelConnection(env, msg.channel, msg.externalId));
			}
		}

		// Team-scoped URL: the account that received the message must belong to
		// the team in the path. A connection owned by anyone else is treated as
		// unverified so its messages are dropped (and a wrong URL answers 401).
		const scopedAwayExternalIds = new Set<string>();
		if (teamId) {
			for (const [externalId, connection] of connections) {
				if (connection && connection.teamId !== teamId) {
					log.warn('rejected_webhook_team_path_mismatch', { provider, externalId, teamId });
					scopedAwayExternalIds.add(externalId);
				}
			}
		}

		// Verify the inbound webhook's authenticity per provider, dropping any
		// message whose owning connection fails its signature check. Each channel
		// signs differently (see below). Where the secret is the tenant's own
		// (every Meta connection made by hand, i.e. all WhatsApp) a missing secret
		// fails CLOSED — there is no platform credential that could stand in for
		// it. The remaining cases keep the accept-and-warn fail-open so newly
		// connected accounts work until their secret is saved.
		if (META_SIGNED_PROVIDERS.has(provider) || NON_META_SIGNED_PROVIDERS.has(provider)) {
			const verified = new Map<string, boolean>();

			if (META_SIGNED_PROVIDERS.has(provider)) {
				// Meta signs every delivery with HMAC-SHA256 of the raw body, keyed
				// with the App Secret of the app that SENT it — which app that is
				// depends on how the connection was made (auth_provider), so the
				// secret is resolved per connection below.
				const signatureHeader = request.headers.get('X-Hub-Signature-256');
				for (const [externalId, connection] of connections) {
					if (scopedAwayExternalIds.has(externalId)) {
						verified.set(externalId, false);
						continue;
					}
					if (!connection) {
						// No active connection owns this account — nothing to verify
						// against, and the ingest loop below drops the message by name.
						// ACK rather than 401 so Meta stops retrying an account we
						// don't serve.
						verified.set(externalId, true);
						continue;
					}
					// Dualhook-onboarded WhatsApp: Meta signs the delivery with
					// DUALHOOK's app secret (not ours), so X-Hub-Signature-256 is not
					// verifiable here. Authenticate instead with the unguessable
					// per-team token we embedded in the override URL we registered with
					// Dualhook (the `?dht=` query param), stored beside the token in
					// Vault. Fail closed on the token we own; the WABA id is validated
					// per message in the ingest loop below.
					if (connection.authProvider === 'dualhook') {
						const expected = credentialString(connection, 'urlToken');
						const provided = url.searchParams.get('dht');
						const ok = !!expected && !!provided && safeEqualStr(expected, provided);
						if (!ok) {
							log.warn('rejecting_dualhook_override_url_token_mismatch', { provider, externalId });
						}
						verified.set(externalId, ok);
						continue;
					}
					// A 'nango' row (IG/FB) runs on the PLATFORM's Meta app, whose secret
					// is entered once in Nango and synced to Vault (channel_app_<channel>,
					// dashboard lib/channels/platform-app-secrets.ts) — verify with that,
					// and fail CLOSED without it. A 'meta_embedded' row is OUR own
					// Tech-Provider WhatsApp app, still verified with META_APP_SECRET
					// (fail closed when unset). A 'manual' row is the TENANT's own
					// app: no platform secret can stand in, so a missing appSecret fails
					// closed.
					if (connection.authProvider === 'nango') {
						const clientSecret = connection.appCredentials.clientSecret;
						const platformSecret = typeof clientSecret === 'string' && clientSecret.length > 0 ? clientSecret : null;
						if (!platformSecret) {
							log.error('rejecting_oauth_row_platform_app_secret_missing', {
								provider,
								externalId,
								id: connection.id,
								teamId: connection.teamId,
							});
							verified.set(externalId, false);
							continue;
						}
						verified.set(externalId, await verifyMetaSignature(platformSecret, raw, signatureHeader));
						continue;
					}
					const platformApp = connection.authProvider === 'meta_embedded';
					const appSecret = credentialString(connection, 'appSecret') ?? (platformApp ? env.META_APP_SECRET : null);
					// Fail CLOSED without a secret — including a 'meta_embedded' row when
					// META_APP_SECRET is unset: those rows are customer-onboarded, so an
					// unset secret must never let unsigned deliveries through.
					if (!appSecret) {
						log.error(
							platformApp
								? 'rejecting_embedded_signup_row_meta_app_secret_unset'
								: 'rejecting_connection_team_has_no_app_secret_save_meta',
							{ provider, externalId, id: connection.id, teamId: connection.teamId },
						);
						verified.set(externalId, false);
						continue;
					}
					verified.set(externalId, await verifyMetaSignature(appSecret, raw, signatureHeader));
				}
			} else {
				// Twilio (X-Twilio-Signature), LINE (X-Line-Signature), Twitter
				// (X-Twitter-Webhooks-Signature), Telegram (secret_token header),
				// TikTok (TikTok-Signature) and generic email (shared secret) — see
				// utils/channel-signature.ts.
				const ctx = { rawBody: raw, headers: request.headers, url };
				for (const [externalId, connection] of connections) {
					if (!connection) {
						// Same as the Meta branch: no active connection owns this
						// account, so there is nothing to verify against and the ingest
						// loop drops the message by name. ACK rather than 401 so the
						// provider stops retrying an account we no longer serve.
						verified.set(externalId, true);
						continue;
					}
					let credentials = connection.credentials;
					// A Nango row runs on the PLATFORM's app for this channel, which
					// signs every delivery with that app's secret — so verify with the
					// platform app credentials from Vault (channel_app_<channel>, synced
					// from Nango by the dashboard), and fail CLOSED without them: the
					// business never held a secret of its own that could stand in. A
					// manual row keeps verifying with its own secret.
					if (connection.authProvider === 'nango') {
						if (Object.keys(connection.appCredentials).length === 0) {
							log.error('rejecting_oauth_row_platform_app_secret_missing', {
								provider,
								externalId,
								id: connection.id,
								teamId: connection.teamId,
							});
							verified.set(externalId, false);
							continue;
						}
						credentials = { ...credentials, ...connection.appCredentials };
					}
					const result = await verifyChannelSignature(provider, credentials, ctx);
					if (result === null) {
						log.warn('no_webhook_secret_configured_accepting_unverified_webhook', { provider, externalId });
						verified.set(externalId, true);
					} else {
						verified.set(externalId, result);
					}
				}
			}

			const before = inbound.length;
			inbound = inbound.filter((msg) => verified.get(msg.externalId) === true);
			if (inbound.length === 0) {
				log.warn('rejected_webhook_invalid_signature', { provider });
				return new Response('Invalid signature', { status: 401 });
			}
			if (inbound.length < before) {
				log.warn('messages_dropped_invalid_signature', { dropped: before - inbound.length, provider });
			}
		}

		// ACK fast (providers time webhooks out in seconds); process in background.
		const accepted = inbound;
		ctx.waitUntil(
			(async () => {
				for (const msg of accepted) {
					log.info('msg', { msg });
					const connection = connections.get(msg.externalId);
					if (!connection) {
						log.warn('no_active_connection_for_inbound_message', { channel: msg.channel, externalId: msg.externalId });
						continue;
					}
					// Dualhook inbound is authenticated by the override-URL token (above);
					// as defence-in-depth, drop any message whose WABA id doesn't match the
					// connection we resolved by phone_number_id.
					if (
						connection.authProvider === 'dualhook' &&
						connection.wabaId &&
						msg.wabaId &&
						msg.wabaId !== connection.wabaId
					) {
						log.warn('dropping_dualhook_message_waba_id_mismatch', {
							externalId: msg.externalId,
							expected: connection.wabaId,
							got: msg.wabaId,
						});
						continue;
					}
					try {
						await processInboundMessage(env, msg, connection);
					} catch (error) {
						log.error('process_inbound_message_for_failed', { provider, error });
					}
				}
			})(),
		);

		return Response.json({ ok: true, accepted: accepted.length });
	} catch (error) {
		// Never return non-200 — providers retry-storm on errors.
		log.error('post_handler_failed_for', { provider, error });
		return Response.json({ ok: false, reason: 'handler_error' });
	}
}

/**
 * POST /channels/whatsapp/<teamId> for a connection whose provider is GetGabs.
 * Authenticated before the body is read as anything (source IP against
 * GETGABS_WEBHOOK_IPS); a failure answers 401 and logs the reason — never
 * the body or any secret. An accepted delivery is ACKed immediately and
 * processed in the background, like every other channel.
 */
async function handleGetgabsWebhook(request: Request, env: Env, ctx: ExecutionContext, connection: ChannelConnection): Promise<Response> {
	try {
		const raw = await request.text();
		const auth = verifyGetgabsWebhook(env, request);
		if (!auth.ok) {
			log.warn('getgabs_webhook_rejected', { status: 'error', reason: auth.reason, teamId: connection.teamId, id: connection.id });
			return new Response('Unauthorized', { status: 401 });
		}

		const inbound = parseGetgabsInbound(parseRawBody(raw), connection);
		if (inbound.length === 0) {
			const body = parseRawBody(raw);
			log.info('getgabs_webhook_ignored', {
				status: 'skipped',
				...explainGetgabsIgnored(body),
				// TEMPORARY: the raw payload (it contains customer phone numbers and message
				// text) while we learn what GetGabs actually sends. Remove once the shape is known.
				payload: raw.slice(0, 2000),
				payloadBytes: raw.length,
				teamId: connection.teamId,
				id: connection.id,
			});
			return Response.json({ ok: true, ignored: true });
		}
		log.info('getgabs_messages_accepted', { status: 'success', count: inbound.length, teamId: connection.teamId, id: connection.id });

		ctx.waitUntil(
			(async () => {
				for (const msg of inbound) {
					try {
						await processInboundMessage(env, msg, connection);
					} catch (error) {
						log.error('process_inbound_message_for_failed', { provider: 'whatsapp', transport: 'getgabs', error });
					}
				}
			})(),
		);
		return Response.json({ ok: true, accepted: inbound.length });
	} catch (error) {
		// Like every webhook here: never a non-200 for our own failures.
		log.error('getgabs_webhook_handler_failed', { error });
		return Response.json({ ok: false, reason: 'handler_error' });
	}
}

/**
 * POST /channels/whatsapp/<teamId>/whatsapp-integration/send-message — GetGabs'
 * incoming-chat webhook: one URL per business, ending in the slug GetGabs
 * documents (`/whatsapp-integration/send-message`). Only a team whose active WhatsApp connection runs on GetGabs is
 * served; anything else is a 404, never handed to the Meta handler.
 */
export async function handleGetgabsRoute(request: Request, env: Env, ctx: ExecutionContext, teamId: string): Promise<Response> {
	// Logged before any lookup, so a hit on the URL is visible even when it is then refused.
	log.info('getgabs_webhook_received', { teamId });
	if (!TEAM_ID_PATTERN.test(teamId)) {
		log.warn('getgabs_webhook_not_served', { status: 'skipped', reason: 'invalid_team_id', teamId });
		return new Response('Not Found', { status: 404 });
	}
	const connection = await getActiveChannelConnection(env, teamId, 'whatsapp');
	if (!isGetgabsConnection(connection)) {
		log.warn('getgabs_webhook_not_served', { status: 'skipped', reason: 'no_active_getgabs_connection', teamId });
		return new Response('Not Found', { status: 404 });
	}
	return await handleGetgabsWebhook(request, env, ctx, connection);
}
