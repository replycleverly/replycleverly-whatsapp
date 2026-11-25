import app from './widget-app';
import { AgentDispatcher } from './agent-dispatcher';
import { ChatRoom } from './chat-room';
import { TeamPresence } from './team-presence';
import { TeamMetadataDO } from './team-metadata-do';
import { MESSAGE_SENDER_TYPE } from '../lib/constants/chat-room.constants';
import { isAuthorizedRcApiKey } from '../utils/rc-api-key';
import { purgeWidgetConfigSource } from '../utils/widget-config-cache';
import { verifySessionToken } from '../utils/tokens';
import { handleChannelVerify, handleChannelWebhook, handleGetgabsRoute } from '../routes/channel-webhook';
import { handleAiAnswer } from '../routes/ai-answer';
import { handleExternalApiTest } from '../routes/external-api-test';
import { getChatRoomStub } from '../utils/do-location';
import { withWritePgClient } from '../utils/pg';
import { pollYouTubeComments } from '../utils/youtube-poller';
import { createLogger } from '../utils/logger';

const log = createLogger('widget_websocket');

export { AgentDispatcher, ChatRoom, TeamPresence, TeamMetadataDO };

const corsHeaders: Record<string, string> = {
	'Access-Control-Allow-Origin': '*',
	'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS',
	'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-RC-API-KEY',
};

function withCors(response: Response, request: Request): Response {
	if (request.headers.get('Upgrade')?.toLowerCase() === 'websocket' || response.status === 101) {
		return response;
	}

	const headers = new Headers(response.headers);
	for (const [key, value] of Object.entries(corsHeaders)) {
		headers.set(key, value);
	}
	return new Response(response.body, {
		status: response.status,
		statusText: response.statusText,
		headers,
	});
}

/** Days without any message before an open conversation auto-resolves. */
const DEFAULT_AUTO_RESOLVE_IDLE_DAYS = 7;

/**
 * Auto-resolve abandoned conversations: any open or snoozed conversation whose
 * latest message (or creation, when empty) is older than the idle window is
 * marked resolved.
 *
 * This is the backstop for everything the ChatRoom idle alarm deliberately does
 * not close: a conversation a human touched is left open for that person to
 * resolve, and this is what happens when nobody ever does. AI-only chats are
 * already resolved at the 15-minute mark and never reach here. 'snoozed' is
 * kept in the filter for rows left in that state before the worker stopped
 * writing it. Silent close — no CSAT prompt; the customer is long gone, and if
 * they ever come back their message opens a NEW conversation, because resolved
 * is terminal (see ChatRoom ingest / utils/conversation-lifecycle.ts).
 */
async function autoResolveIdleConversations(env: Env): Promise<void> {
	const configured = Number(env.AUTO_RESOLVE_IDLE_DAYS);
	const idleDays = Number.isFinite(configured) && configured > 0 ? configured : DEFAULT_AUTO_RESOLVE_IDLE_DAYS;

	// One statement so the lifecycle markers the dashboard thread renders
	// ("Resolved on …") can only exist for rows this sweep actually closed: the
	// CTE's RETURNING is the exact set, and both writes commit together.
	const result = await withWritePgClient(
		env,
		`WITH closed AS (
		   UPDATE conversations c
		      SET status = 'resolved', updated_at = now()
		    WHERE c.status IN ('open', 'snoozed')
		      AND COALESCE(
		            (SELECT max(m.created_at) FROM messages m WHERE m.conversation_id = c.id),
		            c.created_at
		          ) < now() - make_interval(days => $1)
		  RETURNING c.id
		 )
		 INSERT INTO conversation_status_events (conversation_id, status, source)
		 SELECT id, 'resolved', 'idle_cron' FROM closed`,
		[idleDays],
	);
	log.info('idle_conversations_auto_resolved', { fn: 'scheduled', resolved: result.rowCount ?? 0, idleDays });
}

/** Cron that polls YouTube for new comments (no webhook exists). Keep in sync with wrangler.jsonc. */
const YOUTUBE_POLL_CRON = '*/10 * * * *';

const worker = {
	async scheduled(controller: ScheduledController, env: Env, ctx: ExecutionContext): Promise<void> {
		if (controller.cron === YOUTUBE_POLL_CRON) {
			ctx.waitUntil(
				pollYouTubeComments(env).catch((error) => {
					log.error('youtube_poll_failed', { fn: 'scheduled', error });
				}),
			);
			return;
		}
		ctx.waitUntil(
			autoResolveIdleConversations(env).catch((error) => {
				log.error('auto_resolve_failed', { fn: 'scheduled', error });
			}),
		);
	},

	async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
		const url = new URL(request.url);

		const presenceMatch = url.pathname.match(/^\/presence\/([a-zA-Z0-9_-]+)/);
		if (presenceMatch) {
			if (request.method === 'OPTIONS') {
				return new Response(null, { status: 204, headers: corsHeaders });
			}

			const teamId = presenceMatch[1];
			const id = env.TEAM_PRESENCE?.idFromName(teamId);
			const presence = env.TEAM_PRESENCE?.get(id!);
			const response = await presence?.fetch(request);
			return withCors(response!, request);
		}

		// Waiting-queue control for the dashboard: an agent releasing a claimed
		// conversation puts it back in the queue (fresh wait window + alert), and
		// claiming one cancels its entry. Trusted server-to-server only.
		const queueMatch = url.pathname.match(/^\/queue\/([a-zA-Z0-9_-]+)\/(enqueue|cancel)$/);
		if (queueMatch) {
			if (request.method === 'OPTIONS') {
				return new Response(null, { status: 204, headers: corsHeaders });
			}
			if (request.method !== 'POST') {
				return withCors(new Response('Method Not Allowed', { status: 405 }), request);
			}
			if (!isAuthorizedRcApiKey(request, env.RC_API_KEY)) {
				return withCors(new Response('Unauthorized', { status: 401 }), request);
			}

			const teamId = queueMatch[1];
			const action = queueMatch[2];
			const dispatcherId = env.AGENT_DISPATCHER?.idFromName(teamId);
			const dispatcher = env.AGENT_DISPATCHER?.get(dispatcherId!);
			if (!dispatcher) {
				return withCors(Response.json({ error: 'Queue service unavailable' }, { status: 503 }), request);
			}

			const body = await request.text();
			const response = await dispatcher.fetch(
				new Request(`https://internal/${action}`, {
					method: 'POST',
					headers: { 'Content-Type': 'application/json' },
					body,
				}),
			);
			return withCors(response, request);
		}

		// GetGabs incoming-chat webhook: the full per-business path, ending in the
		// slug GetGabs documents (/whatsapp-integration/send-message).
		const getgabsMatch = url.pathname.match(/^\/channels\/whatsapp\/([a-zA-Z0-9-]{1,64})\/whatsapp-integration\/send-message$/);
		if (getgabsMatch) {
			if (request.method === 'POST') {
				return withCors(await handleGetgabsRoute(request, env, ctx, getgabsMatch[1]), request);
			}
			return withCors(new Response('OK', { status: 200 }), request);
		}

		// Inbound messaging-channel webhooks (Meta, Twilio, Telegram, ...).
		// `/channels/<provider>` is the shared URL; `/channels/<provider>/<teamId>`
		// scopes a Meta webhook to one business (see routes/channel-webhook.ts).
		const channelMatch = url.pathname.match(/^\/channels\/([a-zA-Z0-9_-]+)(?:\/([a-zA-Z0-9-]{1,64}))?$/);
		if (channelMatch) {
			const provider = channelMatch[1];
			const teamId = channelMatch[2];
			if (request.method === 'OPTIONS') {
				return new Response(null, { status: 204, headers: corsHeaders });
			}
			if (request.method === 'GET') {
				return withCors(await handleChannelVerify(provider, url, env, teamId), request);
			}
			if (request.method === 'POST') {
				return withCors(await handleChannelWebhook(request, env, ctx, provider, teamId), request);
			}
			// Providers only ever GET (verify) or POST (events); ACK anything else.
			return withCors(new Response('OK', { status: 200 }), request);
		}

		const teamMetadataRefreshMatch = url.pathname.match(/^\/team-metadata\/([a-zA-Z0-9_-]+)\/refresh-allowed-content-types$/);
		if (teamMetadataRefreshMatch) {
			if (request.method === 'OPTIONS') {
				return new Response(null, { status: 204, headers: corsHeaders });
			}

			if (request.method !== 'POST') {
				return withCors(new Response('Method Not Allowed', { status: 405 }), request);
			}

			// Observability: record who invoked the allowed-content-types refresh.
			// The Cloud Run extraction engine tags its calls (User-Agent +
			// X-RC-Source, see cloud-run/knowledge-doc-handler/modules/
			// content_type_refresh.py) so these logs confirm a KB extraction — not
			// something else — triggered the cache rebuild. Logged before auth so a
			// misconfigured or unauthorized caller is still visible.
			log.info('refresh_request_received', {
				component: 'content_type_refresh',
				teamId: teamMetadataRefreshMatch[1],
				source: request.headers.get('X-RC-Source') ?? 'unknown',
				userAgent: request.headers.get('User-Agent') ?? 'unknown',
				correlationId: request.headers.get('X-Correlation-Id') ?? null,
				rayId: request.headers.get('cf-ray') ?? null,
			});

			if (!isAuthorizedRcApiKey(request, env.RC_API_KEY)) {
				log.warn('unauthorized_refresh_request_rejected', {
					component: 'content_type_refresh',
					teamId: teamMetadataRefreshMatch[1],
					source: request.headers.get('X-RC-Source') ?? 'unknown',
					userAgent: request.headers.get('User-Agent') ?? 'unknown',
				});
				return withCors(new Response('Unauthorized', { status: 401 }), request);
			}

			const teamId = teamMetadataRefreshMatch[1];
			const metadataId = env.TEAM_METADATA?.idFromName(teamId);
			const metadataStub = env.TEAM_METADATA?.get(metadataId!);
			if (!metadataStub) {
				return withCors(Response.json({ error: 'Team metadata service unavailable' }, { status: 503 }), request);
			}

			const response = await metadataStub.fetch(
				new Request(`https://metadata.internal/refresh-allowed-content-types?team_id=${teamId}`, { method: 'POST' }),
			);
			return withCors(response, request);
		}

		// Drop a widget token's cached config so the next widget request re-reads
		// from the database. Called by the dashboard on every chatbot_scripts
		// write (see lib/ai-agent/widget-cache.ts). Without this the KV entry
		// would linger for its TTL and an admin block or an enable/disable toggle
		// would appear not to have taken effect. Guarded by the platform RC_API_KEY.
		const widgetConfigPurgeMatch = url.pathname.match(/^\/widget-config\/([a-zA-Z0-9_-]+)\/purge$/);
		if (widgetConfigPurgeMatch) {
			if (request.method === 'OPTIONS') {
				return new Response(null, { status: 204, headers: corsHeaders });
			}
			if (request.method !== 'POST') {
				return withCors(new Response('Method Not Allowed', { status: 405 }), request);
			}
			if (!isAuthorizedRcApiKey(request, env.RC_API_KEY)) {
				return withCors(new Response('Unauthorized', { status: 401 }), request);
			}

			await purgeWidgetConfigSource(env, widgetConfigPurgeMatch[1]);
			return withCors(Response.json({ ok: true }), request);
		}

		// Stateless AI answer for the dashboard test chat (server-to-server).
		// Same engine as the live widget; no persistence, no credits, no
		// escalation. Guarded by the platform RC_API_KEY.
		if (url.pathname === '/ai/answer') {
			if (request.method === 'OPTIONS') {
				return new Response(null, { status: 204, headers: corsHeaders });
			}
			if (request.method !== 'POST') {
				return withCors(new Response('Method Not Allowed', { status: 405 }), request);
			}
			if (!isAuthorizedRcApiKey(request, env.RC_API_KEY)) {
				return withCors(new Response('Unauthorized', { status: 401 }), request);
			}
			return withCors(await handleAiAnswer(request, env), request);
		}

		// Dashboard "Test" buttons for External API connections/operations
		// (server-to-server). Runs on the live executor and guardrails. Guarded
		// by the platform RC_API_KEY.
		if (url.pathname === '/external-api/test') {
			if (request.method !== 'POST') {
				return new Response('Method Not Allowed', { status: 405 });
			}
			if (!isAuthorizedRcApiKey(request, env.RC_API_KEY)) {
				return new Response('Unauthorized', { status: 401 });
			}
			return handleExternalApiTest(request, env);
		}

		const chatMatch = url.pathname.match(/^\/chat\/([a-zA-Z0-9_-]+)(?:\/(.+))?$/);
		if (chatMatch) {
			if (request.method === 'OPTIONS') {
				return new Response(null, { status: 204, headers: corsHeaders });
			}

			const conversationId = chatMatch[1];
			const subPath = chatMatch[2];
			const isWebSocket = request.headers.get('upgrade')?.toLowerCase() === 'websocket';

			if (!subPath && isWebSocket) {
				const role = url.searchParams.get('role') ?? MESSAGE_SENDER_TYPE.USER;

				if (role === MESSAGE_SENDER_TYPE.USER) {
					const sessionToken = url.searchParams.get('session_token');
					if (typeof sessionToken !== 'string' || sessionToken.trim() === '') {
						log.warn('session_token_not_found_in_url', { conversationId });
						return new Response('Unauthorized', { status: 401 });
					}

					const verified = await verifySessionToken(sessionToken, env.WIDGET_SESSION_SECRET);
					if (!verified || verified.conversation_id !== conversationId) {
						log.warn('invalid_session_token_in_url', { conversationId });
						return new Response('Unauthorized', { status: 401 });
					}
				}
			}
			// Forward the request to the chat room Durable Object
			// Create a new DO for each conversation
			const teamId = url.searchParams.get('team_id') ?? '';
			if (typeof teamId !== 'string' || teamId.trim() === '') {
				log.warn('invalid_team_id_in_url', { conversationId });
				return new Response('Unauthorized', { status: 401 });
			}
			// Without this the worker-side invocation for /chat/* is silent: the
			// handling (and every log line about it) happens in the ChatRoom Durable
			// Object, which Cloudflare records as its OWN invocation entry.
			log.info('chat_request_forwarded', {
				conversationId,
				teamId,
				method: request.method,
				subPath: subPath ?? null,
				websocket: isWebSocket,
			});

			const room = getChatRoomStub(env, conversationId);
			const newUrl = new URL(request.url);
			newUrl.searchParams.set('conversation_id', conversationId);
			newUrl.searchParams.set('team_id', teamId);
			const response = await room?.fetch(new Request(newUrl.toString(), request));
			return withCors(response!, request);
		}

		return app.fetch(request, env, ctx);
	},
};

export default worker;
