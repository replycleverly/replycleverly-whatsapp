import { DurableObject } from 'cloudflare:workers';
import { PRESENCE_STATUS, type PresenceStatus, MESSAGE_SENDER_TYPE } from '../lib/constants/chat-room.constants';
import { authorizeAgentForPresence, extractAgentAccessToken } from '../utils/agents';
import {
	createSupabaseClient,
	getConversationAssignmentState,
	getConversationRouting,
	getOpenConversationIdsForAgent,
	releaseConversationToAi,
} from '../utils/supabase';
import { isAuthorizedRcApiKey, RC_API_KEY_HEADER } from '../utils/rc-api-key';
import { z } from 'zod';
import { AgentPresenceAttachment, ReleaseBody, messageBodySchema, SendMessageBody } from '../lib/types/agent.types';
import type { SupabaseClient } from '@supabase/supabase-js';
import { createLogger } from '../utils/logger';
import { getChatRoomStub } from '../utils/do-location';

const log = createLogger('team_presence');

/**
 * How old an agent's last ping may be before their socket counts as dead.
 *
 * The dashboard pings every 30s, but browsers throttle timers in a hidden tab
 * to roughly once a MINUTE — and an agent watching a chat in another tab is the
 * normal case, not the exception. At the old 60s this left no margin at all:
 * a real incident (2026-09-07 19:33Z) declared an agent with a live, open
 * socket offline at staleMs=60202 — 202ms over — and the customer who had just
 * asked for a human was told the team was unavailable and given a ticket.
 *
 * 150s is 2.5x the throttled cadence, so a backgrounded tab has room while a
 * genuinely dead socket is still reaped inside ~2.5 minutes.
 */
const HEARTBEAT_STALE_MS = 150 * 1000;

/**
 * Per-agent state persisted on the WebSocket across hibernation.
 * Presence is derived from socket state + native ping/pong — not stored here.
 * Availability is owned by PostgreSQL and is never stored in the Durable Object.
 */

enum WebSocketAgentMessageType {
	Connected = 'connected',
}

const typingBodySchema = z.object({
	conversationId: z.string(),
	candidateAgentIds: z.array(z.string()),
	isTyping: z.boolean(),
	sender: z.enum([MESSAGE_SENDER_TYPE.USER, MESSAGE_SENDER_TYPE.BOT, MESSAGE_SENDER_TYPE.AGENT, MESSAGE_SENDER_TYPE.SYSTEM]),
	visitorId: z.string().optional(),
});

type SendTypingBody = z.infer<typeof typingBodySchema>;

export class TeamPresence extends DurableObject<Env> {
	private readonly supabase: SupabaseClient;

	constructor(ctx: DurableObjectState, env: Env) {
		super(ctx, env);
		this.supabase = createSupabaseClient(env);
		// Automatically replies "pong" whenever a client sends "ping"
		this.ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('ping', 'pong'));
	}

	async fetch(request: Request): Promise<Response> {
		const url = new URL(request.url);
		const pathname = url.pathname;
		const pathMatch = this.getPathMatch(pathname);
		if (!pathMatch) {
			return new Response('Not Found', { status: 404 });
		}
		const teamId = url.searchParams.get('team_id') ?? pathMatch[1] ?? ''; // [1] is the team_id
		const action = url.searchParams.get('action') ?? pathMatch?.[2] ?? null; // [2] is the action

		if (request.headers.get('upgrade') === 'websocket') {
			log.info('handling_web_socket_request');
			return await this.handleWebSocket(request, teamId);
		}

		if (action === 'release' && request.method === 'POST') {
			log.info('handling_release_request');
			return await this.handleRelease(request);
		}

		if (action === 'notify_queue' && request.method === 'POST') {
			log.info('handling_notify_queue_request');
			return await this.handleNotifyQueue(request);
		}

		if (action === 'notify_unqueue' && request.method === 'POST') {
			log.info('handling_notify_unqueue_request');
			return await this.handleNotifyUnqueue(request);
		}

		if (action === 'notify_conversation_resolved' && request.method === 'POST') {
			log.info('handling_notify_conversation_resolved_request');
			return await this.handleNotifyConversationResolved(request);
		}

		if (action === 'availability' && request.method === 'GET') {
			log.info('handling_availability_request');
			return this.handleAvailability(request);
		}

		if (action === 'send_message_to_agent' && request.method === 'POST') {
			log.info('handling_send_message_to_agent_request');
			return await this.handleSendMessage(request);
		}

		if (action === 'send_message_to_user' && request.method === 'POST') {
			log.info('handling_send_message_to_user_request');
			return await this.handleSendMessageToUser(request, teamId);
		}

		if (action === 'send_typing_to_agent' && request.method === 'POST') {
			log.info('handling_send_typing_to_agent_request');
			return await this.handleSendTyping(request);
		}

		return new Response('Not Found', { status: 404 });
	}

	private getPathMatch(pathname: string): RegExpMatchArray | null {
		const regex =
			/^\/presence\/([a-zA-Z0-9_-]+)(?:\/(release|availability|notify_queue|notify_unqueue|notify_conversation_resolved|send_message_to_agent|send_message_to_user|send_typing_to_agent))?$/;
		return pathname.match(regex) ?? null;
	}

	/**
	 * Handle WebSocket request.
	 * @param request - The request object.
	 * @param teamId - The team ID.
	 * @returns The response object.
	 */
	private async handleWebSocket(request: Request, teamId: string): Promise<Response> {
		const url = new URL(request.url);
		if (!teamId) {
			log.error('team_id_is_required');
			return new Response('team_id is required', { status: 400 });
		}

		const agentId = url.searchParams.get('agent_id');
		if (!agentId) {
			log.error('agent_id_is_required');
			return new Response('agent_id is required', { status: 400 });
		}

		const accessToken = extractAgentAccessToken(request, url);
		const auth = await authorizeAgentForPresence(this.env, this.supabase, {
			agentId,
			teamId,
			accessToken,
		});
		if (!auth.authorized) {
			log.error('authorization_failed', { message: auth.message, httpStatus: auth.status });
			return new Response(auth.message, { status: auth.status });
		}

		// Checked before accepting so the new socket doesn't count: a second
		// tab/device for an already-online agent must not re-broadcast presence.
		const wasAlreadyOnline = this.findAgentSocket(agentId) !== null;

		const { 0: client, 1: server } = new WebSocketPair();
		this.ctx.acceptWebSocket(server);

		const attachment: AgentPresenceAttachment = {
			agentId,
			teamId,
			lastSeenAt: Date.now(),
		};
		log.info('socket_attachment_stored', { attachment });
		server.serializeAttachment(attachment);
		log.info('sending_connected_message', { attachment });
		server.send(
			JSON.stringify({
				type: WebSocketAgentMessageType.Connected,
				last_seen_at: attachment.lastSeenAt,
			}),
		);

		this.ctx.waitUntil(this.notifyAgentDispatcherAvailable(teamId));
		if (!wasAlreadyOnline) {
			this.ctx.waitUntil(this.broadcastAgentPresenceToAssignedConversations(agentId, true));
		}

		return new Response(null, { status: 101, webSocket: client });
	}

	/**
	 * Handle incoming WebSocket messages.
	 * @param ws - The WebSocket object.
	 * @param message - The message object.
	 */
	async webSocketMessage(ws: WebSocket, message: string | ArrayBuffer) {
		const raw = typeof message === 'string' ? message : new TextDecoder().decode(message);
		const attachment = ws.deserializeAttachment() as AgentPresenceAttachment | null;
		if (!attachment) return;

		let msg: { type?: string };
		try {
			msg = JSON.parse(raw);
		} catch {
			ws.send(JSON.stringify({ type: 'error', message: 'Invalid JSON' }));
			return;
		}

		// Availability is changed via PostgreSQL UI actions, not websocket messages.
		// Presence is computed automatically — agents cannot set it manually.
		log.info('ignoring_unknown_client_frame', { type: msg.type, agentId: attachment.agentId });
		ws.send(JSON.stringify({ type: 'error', message: 'Unknown type' }));
	}

	// Handle WebSocket close events
	async webSocketClose(ws: WebSocket, code: number, reason: string, wasClean: boolean) {
		// Disconnect marks presence OFFLINE automatically via computePresence.
		// Assignments are untouched: a disconnected agent still owns the chats
		// they claimed, and reclaiming them is a deliberate Release, not a timeout.
		log.info('agent_disconnected', { code, clean: wasClean, active: this.ctx.getWebSockets().length });

		// Only the agent's last socket going away flips them offline for widgets;
		// findAgentSocket ignores non-OPEN sockets, so the closing one is excluded.
		const attachment = ws.deserializeAttachment() as AgentPresenceAttachment | null;
		if (attachment && !this.findAgentSocket(attachment.agentId)) {
			this.ctx.waitUntil(this.broadcastAgentPresenceToAssignedConversations(attachment.agentId, false));
		}
	}

	// Handle WebSocket error events
	async webSocketError(ws: WebSocket, error: unknown) {
		log.error('socket_error', { error });
	}

	/**
	 * Handle release request.
	 * @param request - The request object.
	 * @returns The response object.
	 */
	private async handleRelease(request: Request): Promise<Response> {
		// The public router forwards /presence/* straight into this DO, so
		// release must be restricted to trusted servers (dashboard backend,
		// internal worker calls) — otherwise anyone could unassign conversations.
		if (!isAuthorizedRcApiKey(request, this.env.RC_API_KEY)) {
			return Response.json({ error: 'Unauthorized' }, { status: 401 });
		}

		let body: ReleaseBody;
		try {
			body = (await request.json()) as ReleaseBody;
		} catch {
			return Response.json({ error: 'Invalid JSON' }, { status: 400 });
		}

		if (!body.conversation_id) {
			return Response.json({ error: 'conversation_id is required' }, { status: 400 });
		}

		const url = new URL(request.url);
		const pathMatch = this.getPathMatch(url.pathname);
		const teamId = url.searchParams.get('team_id') ?? pathMatch?.[1] ?? '';

		// Release-to-AI closes the active assignment history row and clears assigned_agent_id.
		const released = await releaseConversationToAi(this.supabase, body.conversation_id);
		if (!released.released) {
			return Response.json({ error: 'Failed to release conversation' }, { status: 500 });
		}

		const agentId = body.agent_id ?? released.previous_agent_id;

		// Every release path funnels through here (dashboard Release / Resolve /
		// Takeover-to-AI, and the worker's own timeout release), so this is the
		// one place that has to tell the widget custody went back to the AI.
		this.ctx.waitUntil(this.broadcastAgentReleasedToConversation(body.conversation_id, agentId));

		if (!agentId) {
			return Response.json({ ok: true, released: true, previous_agent_id: null });
		}

		if (teamId) {
			this.ctx.waitUntil(this.notifyAgentDispatcherAvailable(teamId));
		}

		return Response.json({
			ok: true,
			released: true,
			agent_id: agentId,
			previous_agent_id: released.previous_agent_id,
		});
	}

	/**
	 * A conversation entered the waiting queue, or is still waiting — tell every
	 * connected agent so their dashboard can raise the alert (sound + toast) and
	 * refresh the Unassigned list. The dispatcher re-sends this while nobody has
	 * claimed the conversation, and each re-send rings again. Trusted callers
	 * only: the frame drives an audible alert, so a visitor must not be able to
	 * fire it.
	 */
	private async handleNotifyQueue(request: Request): Promise<Response> {
		if (!isAuthorizedRcApiKey(request, this.env.RC_API_KEY)) {
			return Response.json({ error: 'Unauthorized' }, { status: 401 });
		}

		let body: { conversation_id?: string; reason?: string | null; escalated_at?: number | null; alerted_at?: number | null };
		try {
			body = (await request.json()) as typeof body;
		} catch {
			return Response.json({ error: 'Invalid JSON' }, { status: 400 });
		}

		if (!body.conversation_id) {
			return Response.json({ error: 'conversation_id is required' }, { status: 400 });
		}

		const frame = JSON.stringify({
			type: 'conversation_queued',
			conversationId: body.conversation_id,
			reason: body.reason ?? null,
			// The handover this alert belongs to (stable across re-alerts) …
			escalated_at: body.escalated_at ?? Date.now(),
			// … and this individual alert (re-stamped by every watchdog nudge).
			// The dashboard rings per alert and keeps one toast per handover, so
			// dropping either one would either silence the nudges or stack toasts.
			alerted_at: body.alerted_at ?? body.escalated_at ?? Date.now(),
		});

		let delivered = 0;
		for (const ws of this.ctx.getWebSockets()) {
			if (ws.readyState !== WebSocket.READY_STATE_OPEN) continue;
			ws.send(frame);
			delivered += 1;
		}

		log.info('broadcast_queued_conversation_alert', { delivered, conversation_id: body.conversation_id });
		return Response.json({ ok: true, delivered });
	}

	/**
	 * A conversation was resolved by the system (a comment closed after an agent's
	 * reply) — tell every connected agent so it drops out of their open list live.
	 * Trusted callers only, like the other notify_* frames.
	 */
	private async handleNotifyConversationResolved(request: Request): Promise<Response> {
		if (!isAuthorizedRcApiKey(request, this.env.RC_API_KEY)) {
			return Response.json({ error: 'Unauthorized' }, { status: 401 });
		}

		let body: { conversation_id?: string; source?: string | null };
		try {
			body = (await request.json()) as typeof body;
		} catch {
			return Response.json({ error: 'Invalid JSON' }, { status: 400 });
		}
		if (!body.conversation_id) {
			return Response.json({ error: 'conversation_id is required' }, { status: 400 });
		}

		const frame = JSON.stringify({
			type: 'conversation_resolved',
			conversationId: body.conversation_id,
			source: body.source ?? null,
		});

		let delivered = 0;
		for (const ws of this.ctx.getWebSockets()) {
			if (ws.readyState !== WebSocket.READY_STATE_OPEN) continue;
			ws.send(frame);
			delivered += 1;
		}

		log.info('broadcast_conversation_resolved', { delivered, conversation_id: body.conversation_id, source: body.source ?? null });
		return Response.json({ ok: true, delivered });
	}

	/**
	 * A conversation LEFT the waiting queue — an agent claimed it, it was
	 * resolved, or the wait expired into a ticket. Tell every connected agent so
	 * their dashboard stops the waiting-customer alert, which otherwise keeps
	 * ringing until it ages out on its own (ALERT_STALE_AFTER_MS in the
	 * dashboard's lib/conversations/queue-alert.ts).
	 *
	 * The counterpart to notify_queue, and trusted callers only for the same
	 * reason: a visitor must not be able to silence a team's alert.
	 */
	private async handleNotifyUnqueue(request: Request): Promise<Response> {
		if (!isAuthorizedRcApiKey(request, this.env.RC_API_KEY)) {
			return Response.json({ error: 'Unauthorized' }, { status: 401 });
		}

		let body: { conversation_id?: string; reason?: string | null };
		try {
			body = (await request.json()) as typeof body;
		} catch {
			return Response.json({ error: 'Invalid JSON' }, { status: 400 });
		}

		if (!body.conversation_id) {
			return Response.json({ error: 'conversation_id is required' }, { status: 400 });
		}

		const frame = JSON.stringify({
			type: 'conversation_unqueued',
			conversationId: body.conversation_id,
			// 'claimed' | 'resolved' | 'timeout' — why the wait ended. The dashboard
			// only needs the id, but this is what makes the log readable.
			reason: body.reason ?? null,
		});

		let delivered = 0;
		for (const ws of this.ctx.getWebSockets()) {
			if (ws.readyState !== WebSocket.READY_STATE_OPEN) continue;
			ws.send(frame);
			delivered += 1;
		}

		log.info('broadcast_unqueued_conversation_alert', {
			delivered,
			conversation_id: body.conversation_id,
			reason: body.reason ?? null,
		});
		return Response.json({ ok: true, delivered });
	}

	/**
	 * How many agents are live right now (ONLINE + fresh ping/pong). Optionally
	 * narrowed to a set of PostgreSQL-eligible agent ids. The widget's online
	 * indicator and the escalation admission gate both read this.
	 */
	private handleAvailability(request: Request): Response {
		const url = new URL(request.url);
		const rawIds = url.searchParams.get('candidate_agent_ids') ?? '';
		const candidateIds = rawIds
			.split(',')
			.map((id) => id.trim())
			.filter((id) => id.length > 0);

		const candidateSet = candidateIds.length > 0 ? new Set(candidateIds) : null;
		const onlineCount = this.getOnlineAgents(candidateSet).length;

		return Response.json({
			online: onlineCount > 0,
			assignable_agent_count: onlineCount,
		});
	}

	/**
	 * Presence is evaluated from websocket connectivity and ping/pong freshness.
	 * Stale ping/pong marks an agent offline even if their availability
	 * preference in PostgreSQL remains AVAILABLE.
	 */
	private computePresence(ws: WebSocket, ctx: DurableObjectState, attachment: AgentPresenceAttachment): PresenceStatus {
		log.info('computing_presence', { readyState: ws.readyState });
		if (ws.readyState !== WebSocket.READY_STATE_OPEN) {
			return PRESENCE_STATUS.OFFLINE;
		}
		// Works with native pings — no attachment update needed
		const lastPing = ctx.getWebSocketAutoResponseTimestamp(ws);
		// No ping yet — use connect-time lastSeenAt as the floor
		const referenceTime = lastPing?.getTime() ?? attachment.lastSeenAt;
		log.info('heartbeat_checked', { lastPing, referenceTime, staleMs: Date.now() - referenceTime });
		if (Date.now() - referenceTime > HEARTBEAT_STALE_MS) {
			log.info('agent_offline_due_to_stale_ping');
			return PRESENCE_STATUS.OFFLINE;
		}
		return PRESENCE_STATUS.ONLINE;
	}

	/**
	 * Returns agents whose socket is ONLINE. There is no capacity filter —
	 * conversations are claimed, not pushed, so an agent's open-chat count
	 * never makes them unreachable.
	 * When candidateIds is provided, only PostgreSQL-eligible agents are considered.
	 */
	private getOnlineAgents(candidateIds: Set<string> | null): Array<{ ws: WebSocket; attachment: AgentPresenceAttachment }> {
		const agents: Array<{ ws: WebSocket; attachment: AgentPresenceAttachment }> = [];
		const seen = new Set<string>();
		log.info('member_sockets_checked', { hasMembers: this.ctx.getWebSockets().length > 0 });
		for (const ws of this.ctx.getWebSockets()) {
			if (ws.readyState !== WebSocket.READY_STATE_OPEN) {
				log.info('agent_socket_not_open', { readyState: ws.readyState });
				continue;
			}

			const attachment = ws.deserializeAttachment() as AgentPresenceAttachment | null;
			if (!attachment || seen.has(attachment.agentId)) {
				log.info('agent_attachment_not_found_or_already_seen', { agentId: attachment?.agentId });
				continue;
			}

			seen.add(attachment.agentId);

			if (candidateIds && !candidateIds.has(attachment.agentId)) {
				log.info('agent_not_in_candidate_set', { agentId: attachment.agentId });
				continue;
			}
			const isOnline = this.computePresence(ws, this.ctx, attachment) === PRESENCE_STATUS.ONLINE;
			log.info('agent_presence_checked', { online: isOnline });
			if (isOnline) {
				agents.push({ ws, attachment });
			}
		}

		return agents;
	}

	// Find the WebSocket and attachment for an agent by their ID.
	private findAgentSocket(agentId: string): { ws: WebSocket; attachment: AgentPresenceAttachment } | null {
		for (const ws of this.ctx.getWebSockets()) {
			if (ws.readyState !== WebSocket.READY_STATE_OPEN) continue;

			const attachment = ws.deserializeAttachment() as AgentPresenceAttachment | null;
			if (attachment?.agentId === agentId) {
				return { ws, attachment };
			}
		}
		return null;
	}

	// Handle incoming messages from the client, including send message requests.
	private async handleSendMessage(request: Request): Promise<Response> {
		let body: SendMessageBody;
		try {
			body = (await request.json()) as SendMessageBody;
		} catch {
			return Response.json({ error: 'Invalid JSON' }, { status: 400 });
		}

		const parsed = messageBodySchema.safeParse(body);
		if (!parsed.success) {
			log.error('invalid_body', { error: parsed.error });
			return Response.json({ error: 'Invalid body' }, { status: 400 });
		}
		body = parsed.data;

		const frame = JSON.stringify({
			type: 'message',
			message_id: body.messageId,
			conversationId: body.conversationId,
			sender_type: body.sender,
			...(body.surface ? { surface: body.surface } : {}),
		});

		// No candidates → broadcast to every connected agent (unassigned/AI conversations).
		if (!body.candidateAgentIds || body.candidateAgentIds.length === 0) {
			let delivered = 0;
			for (const ws of this.ctx.getWebSockets()) {
				if (ws.readyState !== WebSocket.READY_STATE_OPEN) continue;
				ws.send(frame);
				delivered += 1;
			}
			log.info('broadcast_message_notify_to_team_agents', { delivered, messageId: body.messageId });
			return Response.json({ ok: true, delivered });
		}

		for (const id of body.candidateAgentIds) {
			const agentSocket = this.findAgentSocket(id);
			if (!agentSocket) {
				log.warn('agent_socket_not_found', { id });
				continue;
			}
			agentSocket.ws.send(frame);
			log.info('sent_message_notify_to_agent', { id, messageId: body.messageId });
		}

		return Response.json({ ok: true });
	}

	private async handleSendMessageToUser(request: Request, teamId: string): Promise<Response> {
		if (!teamId) {
			return Response.json({ error: 'team_id is required' }, { status: 400 });
		}

		const conversationId = await this.extractConversationIdFromSendRequest(request);
		if (!conversationId) {
			return Response.json({ error: 'conversationId is required' }, { status: 400 });
		}

		// A comment is open to every agent of the team: nobody claims it, so there is
		// no assignment to require. Anything else is still the assigned agent's alone.
		const routing = await getConversationRouting(this.supabase, conversationId);
		if (routing?.kind === 'comment') {
			if (routing.teamId !== teamId) {
				return Response.json({ error: 'Conversation does not belong to this team' }, { status: 403 });
			}
		} else {
			const assignment = await getConversationAssignmentState(this.supabase, conversationId);
			if (assignment.status !== 'assigned') {
				return Response.json({ error: 'Conversation is not assigned to an agent' }, { status: 409 });
			}
			if (assignment.teamId !== teamId) {
				return Response.json({ error: 'Conversation does not belong to this team' }, { status: 403 });
			}
		}

		const room = getChatRoomStub(this.env, conversationId);
		const forwardUrl = new URL(`https://chat.internal/chat/${conversationId}/messages`);
		forwardUrl.searchParams.set('conversation_id', conversationId);
		// The ChatRoom needs team_id for metadata lookups and attachment R2 paths.
		forwardUrl.searchParams.set('team_id', teamId);

		return room?.fetch(new Request(forwardUrl.toString(), request)) ?? Response.json({ error: 'Chat room not found' }, { status: 404 });
	}

	private async extractConversationIdFromSendRequest(request: Request): Promise<string | null> {
		const contentType = request.headers.get('Content-Type') ?? '';
		if (contentType.includes('multipart/form-data')) {
			const form = await request.clone().formData();
			const value = form.get('conversationId');
			return typeof value === 'string' && value.trim() ? value.trim() : null;
		}

		try {
			const body = (await request.clone().json()) as { conversationId?: string };
			return typeof body.conversationId === 'string' && body.conversationId.trim() ? body.conversationId.trim() : null;
		} catch {
			return null;
		}
	}

	private async handleSendTyping(request: Request): Promise<Response> {
		let body: SendTypingBody;
		try {
			body = (await request.json()) as SendTypingBody;
		} catch {
			return Response.json({ error: 'Invalid JSON' }, { status: 400 });
		}

		const parsed = typingBodySchema.safeParse(body);
		if (!parsed.success) {
			log.error('invalid_typing_body', { error: parsed.error });
			return Response.json({ error: 'Invalid body' }, { status: 400 });
		}
		body = parsed.data;

		for (const id of body.candidateAgentIds) {
			const agentSocket = this.findAgentSocket(id);
			if (!agentSocket) {
				log.warn('agent_socket_not_found_for_typing', { id });
				continue;
			}
			const typingPayload: Record<string, string | boolean> = {
				type: 'typing',
				conversationId: body.conversationId,
				is_typing: body.isTyping,
				sender_type: body.sender,
			};
			if (body.visitorId) {
				typingPayload.visitor_id = body.visitorId;
			}
			agentSocket.ws.send(JSON.stringify(typingPayload));
			log.info('sent_typing_to_agent', { id });
		}

		return Response.json({ ok: true });
	}

	/**
	 * Push agent_presence to the ChatRoom of every open conversation this agent
	 * owns, so widgets flip Online/Offline instantly instead of waiting for the
	 * availability poll. Stale ping/pong produces no close event, so the widget's
	 * poll remains the fallback for that path.
	 */
	private async broadcastAgentPresenceToAssignedConversations(agentId: string, online: boolean): Promise<void> {
		const conversationIds = await getOpenConversationIdsForAgent(this.supabase, agentId);
		if (conversationIds.length === 0) return;
		log.info('broadcasting_agent_presence_to_conversations', { agentId, online, count: conversationIds.length });

		await Promise.allSettled(
			conversationIds.map(async (conversationId) => {
				const room = getChatRoomStub(this.env, conversationId);
				const url = new URL(`https://chat.internal/chat/${conversationId}/agent-presence`);
				url.searchParams.set('conversation_id', conversationId);
				await room?.fetch(
					new Request(url.toString(), {
						method: 'POST',
						headers: {
							'Content-Type': 'application/json',
							[RC_API_KEY_HEADER]: this.env.RC_API_KEY ?? '',
						},
						body: JSON.stringify({ agent_id: agentId, online }),
					}),
				);
			}),
		);
	}

	/**
	 * Push agent_released to the ChatRoom of the conversation that just lost its
	 * human owner, so the widget drops back to its AI-custody state immediately.
	 * The counterpart to broadcastAgentPresenceToAssignedConversations, but for
	 * a single conversation rather than every chat an agent owns.
	 */
	private async broadcastAgentReleasedToConversation(conversationId: string, agentId: string | null): Promise<void> {
		log.info('broadcasting_release_to_conversation', { conversationId, agentId });
		const room = getChatRoomStub(this.env, conversationId);
		const url = new URL(`https://chat.internal/chat/${conversationId}/agent-released`);
		url.searchParams.set('conversation_id', conversationId);
		await room?.fetch(
			new Request(url.toString(), {
				method: 'POST',
				headers: {
					'Content-Type': 'application/json',
					[RC_API_KEY_HEADER]: this.env.RC_API_KEY ?? '',
				},
				body: JSON.stringify({ agent_id: agentId }),
			}),
		);
	}

	private async notifyAgentDispatcherAvailable(teamId: string): Promise<void> {
		const dispatcherId = this.env.AGENT_DISPATCHER?.idFromName(teamId);
		const dispatcher = this.env.AGENT_DISPATCHER?.get(dispatcherId!);
		await dispatcher?.fetch(
			new Request('https://internal/agent-available', {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({ teamId }),
			}),
		);
	}
}
