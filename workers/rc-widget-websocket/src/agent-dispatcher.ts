import { DurableObject } from 'cloudflare:workers';
import { getAgentAssignmentConfig } from '../utils/agent-assignment-config';
import { createSupportTicket, sendAgentWaitTimeoutEmail } from '../utils/agent-wait-timeout';
import { countAssignableAgents } from '../utils/assignment';
import { RC_API_KEY_HEADER } from '../utils/rc-api-key';
import { getTeamConfigFromMetadataDO } from '../utils/team-metadata';
import { getChatRoomStub } from '../utils/do-location';
import {
	createSupabaseClient,
	getConversationById,
	getConversationMemoryFromSupabase,
	recordConversationStatusEvent,
	updateConversationAssignmentStatus,
} from '../utils/supabase';
import type { AssignmentEvent } from '../lib/types/assignment-event.types';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { EnqueuePayload, PendingNotification } from '../lib/types/agent.dispatcher.types';
import { createLogger } from '../utils/logger';

const log = createLogger('agent_dispatcher');

const WAITING_QUEUE_KEY = 'dispatcher:waiting_queue';
const PENDING_NOTIFICATIONS_KEY = 'dispatcher:pending_notifications';
const MAX_DEAD_LETTER_ATTEMPTS = 5;
const IMMEDIATE_NOTIFY_RETRIES = 3;
// A conversation left waiting is re-alerted at most this often, so an agent who
// missed the first nudge gets another — without ringing on every watchdog pass
// (processQueue runs every agent_assignment_check_interval_seconds, default 60).
const RE_ALERT_INTERVAL_MS = 2 * 60_000;

/**
 * The waiting queue for conversations that need a human, one instance per team
 * (idFromName(teamId)).
 *
 * It does NOT hand conversations out — agents claim them from the Unassigned
 * inbox. This object only watches: it drops entries that were claimed or
 * resolved, and when nobody claims one inside the team's wait window it falls
 * back to a support ticket so the customer is never left waiting silently.
 */
export class AgentDispatcher extends DurableObject<Env> {
	private queue: EnqueuePayload[] = [];
	private readonly supabase: SupabaseClient;

	constructor(ctx: DurableObjectState, env: Env) {
		super(ctx, env);
		this.supabase = createSupabaseClient(env);
		this.ctx.blockConcurrencyWhile(async () => {
			const savedQueue = await this.ctx.storage.get<EnqueuePayload[]>(WAITING_QUEUE_KEY);
			if (savedQueue) {
				this.queue = savedQueue;
			}
		});
	}

	async fetch(request: Request): Promise<Response> {
		const url = new URL(request.url);

		if (request.method === 'POST' && url.pathname === '/enqueue') {
			return await this.handleEnqueue(request);
		}

		if (request.method === 'POST' && url.pathname === '/cancel') {
			return await this.handleCancel(request);
		}

		if (request.method === 'POST' && url.pathname === '/agent-available') {
			return await this.handleAgentAvailable();
		}

		return new Response('Not Found', { status: 404 });
	}

	async alarm(): Promise<void> {
		await this.flushPendingNotifications();
		await this.processQueue();
	}

	/**
	 * Enqueue a conversation for assignment.
	 * @param request - The request containing the conversation ID and team ID.
	 * @returns - The result of the handling the enqueue event.
	 */
	private async handleEnqueue(request: Request): Promise<Response> {
		try {
			const payload = (await request.json()) as Omit<EnqueuePayload, 'expiresAt'>;
			const teamConfig = await getTeamConfigFromMetadataDO(this.env, payload.teamId);
			const { timeoutMinutes } = getAgentAssignmentConfig(teamConfig);
			const escalatedAt = payload.escalatedAt || Date.now();
			const expiresAt = escalatedAt + timeoutMinutes * 60_000;

			const existingIndex = this.queue.findIndex((item) => item.conversationId === payload.conversationId);
			if (existingIndex >= 0) {
				const existing = this.queue[existingIndex];
				this.queue[existingIndex] = {
					...existing,
					groupId: payload.groupId ?? existing.groupId,
					escalationMetadata: payload.escalationMetadata ?? existing.escalationMetadata,
					escalatedAt,
					expiresAt,
				};
				await this.persistQueue();
				this.ctx.waitUntil(this.processQueue());
				return Response.json({ ok: true, queued: true, updated: true, position: existingIndex + 1 });
			}

			const entry: EnqueuePayload = {
				...payload,
				escalatedAt,
				expiresAt,
				lastAlertedAt: Date.now(),
			};

			this.queue.push(entry);
			await this.persistQueue();
			// Every path that queues a conversation (widget escalation, an agent
			// releasing one, the dashboard AI runtime) lands here, so this is the
			// single place the team's agents get their first alert. The watchdog
			// (processQueue) re-alerts from then on while it keeps waiting.
			this.ctx.waitUntil(this.broadcastQueuedAlert(entry));
			// …and the single place the escalation joins the conversation's history.
			// Deliberately only on this branch: the update branch above is a
			// conversation ALREADY waiting, and re-enqueueing it is the same
			// escalation, not a new one. conversations.escalated_at cannot record
			// this — it is one column that the next handover overwrites.
			this.ctx.waitUntil(recordConversationStatusEvent(this.supabase, entry.conversationId, 'escalated', 'escalation'));
			this.ctx.waitUntil(this.processQueue());

			return Response.json({ ok: true, queued: true, position: this.queue.length });
		} catch (error) {
			log.error('enqueue_conversation_failed', { error });
			return Response.json({ ok: false, error: 'Failed to enqueue conversation' }, { status: 500 });
		}
	}

	/**
	 * Cancel a queued assignment request when the conversation no longer needs dispatch
	 * (idle close, manual assignment, already assigned, etc.).
	 * @param request - The request containing the conversation ID.
	 * @returns - The result of the handling the cancel event.
	 */
	private async handleCancel(request: Request): Promise<Response> {
		try {
			const { conversationId } = (await request.json()) as { conversationId?: string };
			if (!conversationId) {
				return Response.json({ error: 'conversationId is required' }, { status: 400 });
			}

			const previousLength = this.queue.length;
			const cancelled = this.queue.find((item) => item.conversationId === conversationId);
			this.queue = this.queue.filter((item) => item.conversationId !== conversationId);

			if (this.queue.length !== previousLength) {
				await this.persistQueue();
				await this.scheduleNextAlarm();
				// The customer is somebody's now — stop every agent's alert ringing.
				if (cancelled) {
					this.ctx.waitUntil(this.broadcastUnqueued(cancelled.teamId, conversationId, 'claimed'));
				}
			}

			return Response.json({ ok: true, cancelled: previousLength !== this.queue.length });
		} catch (error) {
			log.error('cancel_queued_conversation_failed', { error });
			return Response.json({ ok: false, error: 'Failed to cancel' }, { status: 500 });
		}
	}

	/**
	 * Tell every connected agent of the team that a conversation is waiting to be
	 * claimed. Best-effort: a failed alert must never fail the queueing itself —
	 * the conversation is already visible in the Unassigned inbox.
	 *
	 * `alerted_at` identifies THIS alert (it is re-stamped on every nudge), while
	 * `escalated_at` identifies the handover it belongs to. The dashboard needs
	 * both: it rings once per alert but keeps one toast per handover.
	 */
	private async broadcastQueuedAlert(entry: EnqueuePayload): Promise<void> {
		try {
			const presenceId = this.env.TEAM_PRESENCE?.idFromName(entry.teamId);
			const presence = this.env.TEAM_PRESENCE?.get(presenceId!);
			await presence?.fetch(
				new Request(`https://presence.internal/presence/${entry.teamId}/notify_queue`, {
					method: 'POST',
					headers: {
						'Content-Type': 'application/json',
						[RC_API_KEY_HEADER]: this.env.RC_API_KEY ?? '',
					},
					body: JSON.stringify({
						conversation_id: entry.conversationId,
						reason: entry.escalationMetadata?.reason ?? null,
						escalated_at: entry.escalatedAt,
						alerted_at: entry.lastAlertedAt ?? entry.escalatedAt,
					}),
				}),
			);
		} catch (error) {
			log.error('broadcast_queued_alert_failed', { conversationId: entry.conversationId, error });
		}
	}

	/**
	 * Tell every connected agent that a conversation LEFT the queue, so their
	 * dashboards stop the waiting-customer alert. Best-effort, exactly like the
	 * queued alert: failing to silence must never fail the claim or the ticket.
	 *
	 * The dashboard also ages an un-nudged alert out by itself, so a missed frame
	 * costs a few more rings rather than an alert that never stops.
	 */
	private async broadcastUnqueued(teamId: string, conversationId: string, reason: 'claimed' | 'resolved' | 'timeout'): Promise<void> {
		try {
			const presenceId = this.env.TEAM_PRESENCE?.idFromName(teamId);
			const presence = this.env.TEAM_PRESENCE?.get(presenceId!);
			await presence?.fetch(
				new Request(`https://presence.internal/presence/${teamId}/notify_unqueue`, {
					method: 'POST',
					headers: {
						'Content-Type': 'application/json',
						[RC_API_KEY_HEADER]: this.env.RC_API_KEY ?? '',
					},
					body: JSON.stringify({ conversation_id: conversationId, reason }),
				}),
			);
		} catch (error) {
			log.error('broadcast_unqueued_alert_failed', { conversationId, reason, error });
		}
	}

	/**
	 * An agent came online (or released a chat). Nothing is handed out — this
	 * just runs a watchdog pass so entries claimed elsewhere are reaped promptly.
	 * @returns - The result of the handling the agent available event.
	 */
	private async handleAgentAvailable(): Promise<Response> {
		this.ctx.waitUntil(this.processQueue());
		return Response.json({ ok: true });
	}

	/**
	 * One watchdog pass over every waiting conversation (not just the head, so a
	 * long-waiting item never blocks the ones behind it). An entry leaves the
	 * queue when an agent claimed it, when it was resolved, or when its wait
	 * window expired and it fell back to a ticket.
	 * @returns - The result of the processing the queue.
	 */
	private async processQueue(): Promise<void> {
		await this.flushPendingNotifications();

		if (this.queue.length === 0) {
			return;
		}

		const now = Date.now();
		const remaining: EnqueuePayload[] = [];
		// Set when we re-stamp a still-waiting entry's lastAlertedAt, so the queue
		// is persisted even when no entry left it this pass.
		let reAlerted = false;

		for (const task of this.queue) {
			const conversation = await getConversationById(this.supabase, task.conversationId);

			// Claimed by an agent, or gone/resolved — either way it is no longer waiting.
			if (!conversation || conversation.assigned_agent_id || conversation.status === 'resolved') {
				log.info('dropping_queued_conversation_no_longer_waiting', {
					conversationId: task.conversationId,
					assigned: Boolean(conversation?.assigned_agent_id),
					status: conversation?.status ?? 'missing',
				});
				// Claimed or closed somewhere this DO never saw (another dashboard,
				// the API, a resolve) — the alert has to stop for everyone.
				this.ctx.waitUntil(
					this.broadcastUnqueued(task.teamId, task.conversationId, conversation?.assigned_agent_id ? 'claimed' : 'resolved'),
				);
				continue;
			}

			if (now >= task.expiresAt) {
				await this.handleWaitTimeout(task);
				continue;
			}

			// Everyone who could have claimed it went away (offline or Away). Don't
			// make the customer sit out the rest of the window for a claim that can
			// no longer come — fall back to a ticket now.
			const assignable = await countAssignableAgents(this.env, { teamId: task.teamId, groupId: task.groupId });
			if (assignable === 0) {
				log.info('no_agents_left_claim_converting_ticket_early', { conversationId: task.conversationId });
				await this.handleWaitTimeout(task);
				continue;
			}

			// Still waiting with agents who could take it: re-alert if it has been a
			// while since the last nudge, so a missed first alert isn't the end of it.
			// Throttled to RE_ALERT_INTERVAL_MS — the pass itself runs far more often.
			const lastAlertedAt = task.lastAlertedAt ?? task.escalatedAt;
			if (now - lastAlertedAt >= RE_ALERT_INTERVAL_MS) {
				task.lastAlertedAt = now;
				reAlerted = true;
				this.ctx.waitUntil(this.broadcastQueuedAlert(task));
			}

			remaining.push(task);
		}

		if (remaining.length !== this.queue.length || reAlerted) {
			this.queue = remaining;
			await this.persistQueue();
		}

		await this.scheduleNextAlarm();
	}

	/**
	 * Handle the wait timeout event.
	 * This function is used to handle the wait timeout event.
	 * It is called when a conversation is timed out.
	 * It is used to ensure that the conversation is timed out and that the ticket is created.
	 * It is also used to ensure that the chat room is notified of the timeout event.
	 * @param task - The task to handle.
	 * @returns - The result of the handling the wait timeout.
	 */
	private async handleWaitTimeout(task: EnqueuePayload): Promise<void> {
		const conversation = await getConversationById(this.supabase, task.conversationId);
		const memory = await getConversationMemoryFromSupabase(this.supabase, task.conversationId);
		const teamConfig = await getTeamConfigFromMetadataDO(this.env, task.teamId);
		const summary = memory?.summary?.trim() || task.escalationMetadata?.updated_summary?.trim() || 'Customer requested human support';

		// A behaviour escalation (complaint / legal threat) already raised its ticket
		// when it entered the queue — the wait expiring is the same event, not a new
		// one, so reuse that ticket rather than filing a duplicate.
		const alreadyRaised = task.escalationMetadata?.raised_ticket;
		if (alreadyRaised) {
			log.info('wait_expired_on_already_ticketed_escalation', { ticketRef: alreadyRaised.reference ?? alreadyRaised.id });
		}
		const ticket = alreadyRaised
			? ({ ok: true, ticketId: alreadyRaised.id, ticketNumber: alreadyRaised.reference ?? alreadyRaised.id, customerEmailed: false } as const)
			: await createSupportTicket(this.supabase, this.env, {
					conversationId: task.conversationId,
					teamId: task.teamId,
					guestEmail: conversation?.guest_email ?? null,
					summary,
					reason: task.escalationMetadata?.reason,
					triggerWords: task.escalationMetadata?.trigger_words,
					// The wait can expire — or an agent's Release can re-enter the queue and
					// convert early — on a conversation that already holds an open ticket.
					// createSupportTicket reuses it rather than filing another.
				});

		// Ticket creation is switched off for this business: there is no ticket to
		// email about or quote. The wait still ends in 'timeout' (Unassigned inbox).
		const ticketsDisabled = !ticket.ok && ticket.disabled === true;

		// The owner's "Ticket Created" template wins when it went out: this notice
		// is the generic fallback for businesses that have not enabled it (or have
		// no SMTP), so sending both would mean two emails about one ticket.
		if (ticketsDisabled) {
			log.info('wait_timeout_without_ticket_creation_disabled', { conversationId: task.conversationId, status: 'skipped' });
		} else if (conversation?.guest_email && ticket.ok && !ticket.customerEmailed) {
			await sendAgentWaitTimeoutEmail(this.supabase, this.env, {
				to: conversation.guest_email,
				conversationId: task.conversationId,
				teamId: task.teamId,
				teamName: teamConfig?.name,
				ticketId: ticket.ticketId,
				ticketReference: ticket.ticketNumber ? ticket.ticketNumber : ticket.ticketId,
			});
		} else if (ticket.ok && ticket.customerEmailed) {
			log.info('customer_already_emailed_ticket_created_template_skipping_fallback_notice', { conversationId: task.conversationId });
		} else {
			log.error('send_agent_wait_timeout_email_failed', {
				conversationId: task.conversationId,
				ticket,
			});
		}

		await updateConversationAssignmentStatus(this.supabase, task.conversationId, 'timeout');
		// The wait ended without an agent. assignment_status now says 'timeout',
		// but that is current state the next escalation rewrites — this row is what
		// keeps the unclaimed wait in the conversation's history.
		await recordConversationStatusEvent(this.supabase, task.conversationId, 'timed_out', 'agent_timeout');
		await this.notifyChatRoom(task.conversationId, task.teamId, { type: 'timeout', ticketNumber: ticket.ok ? ticket.ticketNumber : null, ticketsDisabled });
		// Nobody claimed it and it is a ticket now: there is no longer anything
		// for an agent to answer, so the alert must stop ringing.
		await this.broadcastUnqueued(task.teamId, task.conversationId, 'timeout');
	}

	/**
	 * Notify the chat room of an assignment event.
	 * This function is used to notify the chat room of an assignment event.
	 * It is called when a conversation is timed out.
	 * It is used to ensure that the chat room is notified of the assignment event.
	 * @param conversationId - The conversation ID.
	 * @param teamId - The team ID.
	 * @param event - The assignment event.
	 * @returns - The result of the notifying the chat room.
	 */
	private async notifyChatRoom(conversationId: string, teamId: string, event: AssignmentEvent): Promise<void> {
		const delivered = await this.deliverChatRoomNotification(conversationId, teamId, event);
		if (delivered) {
			return;
		}

		const pending = (await this.ctx.storage.get<PendingNotification[]>(PENDING_NOTIFICATIONS_KEY)) ?? [];
		pending.push({ conversationId, teamId, event, attempts: 0 });
		await this.ctx.storage.put(PENDING_NOTIFICATIONS_KEY, pending);
		log.warn('queued_notification_for_dead_letter_retry', { conversationId, event });
	}

	/**
	 * Deliver a chat room notification.
	 * This function is used to deliver a chat room notification to the chat room.
	 * It is called when a notification is queued.
	 * It is used to ensure that the notification is delivered to the chat room.
	 * @param conversationId - The conversation ID.
	 * @param teamId - The team ID.
	 * @param event - The assignment event.
	 * @returns - The result of the delivering the chat room notification.
	 */
	private async deliverChatRoomNotification(conversationId: string, teamId: string, event: AssignmentEvent): Promise<boolean> {
		const chatRoomStub = getChatRoomStub(this.env, conversationId);
		const url = new URL(`https://chat.internal/chat/${conversationId}/assignment-event`);
		url.searchParams.set('conversation_id', conversationId);
		url.searchParams.set('team_id', teamId);

		for (let attempt = 1; attempt <= IMMEDIATE_NOTIFY_RETRIES; attempt++) {
			try {
				const response = await chatRoomStub?.fetch(
					new Request(url.toString(), {
						method: 'POST',
						headers: {
							'Content-Type': 'application/json',
							[RC_API_KEY_HEADER]: this.env.RC_API_KEY ?? '',
						},
						body: JSON.stringify(event),
					}),
				);

				if (response?.ok) {
					return true;
				}

				log.error('chat_room_notification_failed', {
					attempt,
					status: response?.status,
					conversationId,
					event,
				});
			} catch (error) {
				log.error('chat_room_notification_error', {
					attempt,
					conversationId,
					event,
					error,
				});
			}

			if (attempt < IMMEDIATE_NOTIFY_RETRIES) {
				await new Promise((resolve) => setTimeout(resolve, 50 * attempt));
			}
		}

		return false;
	}

	/**
	 * Flush pending notifications.
	 * This function is used to flush the pending notifications from the Durable Object storage.
	 * It is called when the queue is processed.
	 * It is used to ensure that the pending notifications are delivered to the chat room.
	 * @returns - The result of the flushing the pending notifications.
	 */
	private async flushPendingNotifications(): Promise<void> {
		const pending = (await this.ctx.storage.get<PendingNotification[]>(PENDING_NOTIFICATIONS_KEY)) ?? [];
		if (pending.length === 0) {
			return;
		}

		const stillPending: PendingNotification[] = [];

		for (const item of pending) {
			const delivered = await this.deliverChatRoomNotification(item.conversationId, item.teamId, item.event);
			if (delivered) {
				continue;
			}

			const attempts = item.attempts + 1;
			if (attempts < MAX_DEAD_LETTER_ATTEMPTS) {
				stillPending.push({ ...item, attempts });
			} else {
				log.error('dropping_notification_after_max_retries', { item });
			}
		}

		if (stillPending.length > 0) {
			await this.ctx.storage.put(PENDING_NOTIFICATIONS_KEY, stillPending);
		} else {
			await this.ctx.storage.delete(PENDING_NOTIFICATIONS_KEY);
		}
	}

	/**
	 * Persist the queue.
	 * This function is used to persist the queue to the Durable Object storage.
	 * It is called when the queue is updated.
	 * It is used to ensure that the queue is persisted and that the queue is always available.
	 * @returns - The result of the persisting the queue.
	 */
	private async persistQueue(): Promise<void> {
		await this.ctx.storage.put(WAITING_QUEUE_KEY, this.queue);
	}

	/**
	 * Schedule the next alarm.
	 * This function is used to schedule the next alarm for the AgentDispatcher.
	 * It is called when the queue is not empty or when there are pending notifications.
	 * It is used to ensure that the AgentDispatcher is always running and that the queue is processed.
	 * It is also used to ensure that the AgentDispatcher is always running and that the queue is processed.
	 * @returns - The result of the scheduling the next alarm.
	 */
	private async scheduleNextAlarm(): Promise<void> {
		const hasPendingNotifications = ((await this.ctx.storage.get<PendingNotification[]>(PENDING_NOTIFICATIONS_KEY)) ?? []).length > 0;

		if (this.queue.length === 0 && !hasPendingNotifications) {
			return;
		}

		const now = Date.now();
		const candidates: number[] = [];

		if (hasPendingNotifications) {
			candidates.push(now + 30_000);
		}

		if (this.queue.length > 0) {
			const teamConfig = await getTeamConfigFromMetadataDO(this.env, this.queue[0].teamId);
			const { checkIntervalSeconds } = getAgentAssignmentConfig(teamConfig);
			candidates.push(now + checkIntervalSeconds * 1000);

			let earliestExpiry = this.queue[0].expiresAt;
			for (let i = 1; i < this.queue.length; i++) {
				if (this.queue[i].expiresAt < earliestExpiry) {
					earliestExpiry = this.queue[i].expiresAt;
				}
			}
			candidates.push(earliestExpiry);
		}

		const futureCandidates = candidates.filter((time) => time > now);
		const nextAlarmAt = futureCandidates.length > 0 ? Math.min(...futureCandidates) : now + 1000;
		await this.ctx.storage.setAlarm(nextAlarmAt);
	}
}
