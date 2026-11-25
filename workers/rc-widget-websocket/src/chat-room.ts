import { DurableObject } from 'cloudflare:workers';
import { isConnectionRole, MESSAGE_SENDER_TYPE, MessageSenderType, type ConnectionRole } from '../lib/constants/chat-room.constants';
import { INTENT_ENGINE_TOTAL_BUDGET_MS } from '../lib/constants/escalation-detector.constants';
import {
	createSupabaseClient,
	getAgentDisplayName,
	getConversationAssignmentState,
	getConversationById,
	getConversationCustodyState,
	getConversationMemoryFromSupabase,
	getRecentConversationMessages,
	isAiOwnedEnding,
	isVoiceIncludedInPlan,
	logCreditUsageToLedger,
	recordConversationStatusEvent,
	reopenSnoozedConversation,
	resolveIdleConversation,
	resetQueuedAssignmentStatus,
	resolveCommentAfterAgentReply,
	updateConversationAssignmentStatus,
	upsertConversationMemoryToSupabase,
} from '../utils/supabase';
import {
	deferToDataCollectionAsk,
	hasIntentEngine,
	isExplicitAgentRequest,
	preprocessConversationTurn,
	shouldTriggerEscalation,
	toEscalationMetadata,
} from '../utils/escalation-detector';
import {
	flushDoMessagesToSupabase,
	getConversationMessagesFromDOStorage,
	getRecentMessagesFromDO,
	writeThroughDoMessageToSupabase,
} from '../utils/do-message-sync';
import { createSessionToken, expireDate, SESSION_TOKEN_TTL_SECONDS, verifySessionToken } from '../utils/tokens';
import { classifyCustomerMessage, isTerminalConversationStatus } from '../utils/conversation-lifecycle';
import { broadcastConversationResolvedToTeam, countAssignableAgents, releaseConversationFromAgent, sendMessageToAgent, sendTypingToAgent } from '../utils/assignment';
import { cancelDispatcherQueue } from '../utils/agent-dispatcher';
import { requestConversationHandover, revertConversationHandoverRequest } from '../utils/escalation';
import { isHumanCustody } from '../utils/handover-state';
import { resolveEscalationGroup } from '../utils/group-routing';
import { applyAiLabels } from '../utils/ai-labelling-runner';
import { resolveFallbackMode, shouldRaiseNoAnswerTicket } from '../utils/fallback-mode';
import { createSupportTicket, findOpenTicketForConversation } from '../utils/agent-wait-timeout';
import { authorizeChatMessageRead, authorizeChatRestRequest, ChatAuthResult } from '../utils/chat-auth';
import { justUploadMessageAttachment } from '../utils/attachments';
import { generateChatAnswer } from '../utils/answer-engine';
import { recordOperationCall } from '../utils/external-api';
import { isFlowStale, pruneCallLog, readConfirmation, type CallLog, type ExternalApiFlowState } from '../utils/external-api-request';
import { detectBookingIntent, detectManageAction, detectManageIntent } from '../utils/booking-intent';
import { cancelAppointment, confirmBooking, fetchSlots, holdSlot, lookupAppointments, rescheduleAppointment } from '../utils/booking-client';
import { prepareConversationEndedQuestionnaire, settleConversationEndedQuestionnaire } from '../utils/questionnaire-client';
import {
	buildCancelConfirmMessage,
	buildRescheduleConfirmMessage,
	buildCancelledMessage,
	buildConfirmedMessage,
	buildKeptMessage,
	buildBookingDetailsMessage,
	buildDayQuestion,
	dayForPhrase,
	dayOnPhrase,
	isWeekOnly,
	wantsAnyDay,
	buildKeptAllMessage,
	buildLookupQuestion,
	buildManagePickMessage,
	buildRescheduledMessage,
	buildHeldMessage,
	buildMissingDetailsQuestion,
	buildNoMoreTimesMessage,
	buildOfferMessage,
	buildOptions,
	buildReleasedMessage,
	DETAILS_QUESTION,
	hasRequiredDetails,
	isAffirmation,
	isDecline,
	isHoldLapsed,
	isOfferStale,
	MAX_DETAILS_ASKS,
	parseRequestedDay,
	pickManaged,
	pickOption,
	toManagedAppointment,
	wantsOtherTimes,
	type BookingFlowState,
	type LookupAction,
	type ManageAction,
	type ManagedAppointment,
	type OfferedOption,
	type RequestedDay,
} from '../utils/booking-flow';
import { extractVoicedContactDetails, extractVolunteeredContactDetails } from '../utils/contact-extraction';
import {
	captureContactDetailsFromMessage,
	loadKnownCustomerDetails,
	persistContactDetails,
	sanitizeExtractedContactDetails,
} from '../utils/contact-capture';
import { needsDataCollectionAsk } from '../utils/gemini/gemini-templates';
import {
	getAllowedContentTypesFromMetadataDO,
	getTeamConfigFromMetadataDO,
	isVoiceOnlyAgent,
	isAiChannelEnabled,
	resolveBusinessIndustryLabel,
} from '../utils/team-metadata';
import {
	buildMessageKey,
	buildAttachmentKey,
	isAttachmentStorageKey,
	isMessageStorageKey,
	DO_STORAGE_KEYS,
	getUuidV7,
	type AgentRequestAwaitingReason,
	type ComplaintAwaitingDetails,
	type DoEscalationState,
} from '../utils/keys';
import { usageCounterName } from '../utils/credits';
import { isAuthorizedRcApiKey, RC_API_KEY_HEADER } from '../utils/rc-api-key';
import { CHANNEL_PROVIDERS } from '../utils/channel-providers';
import { markdownToPlainText } from '../utils/message-text';
import { isAiAllowed, isAutomatedMessageAllowed, publicSurfaceOf } from '../utils/channel-surface';
import { getActiveChannelConnection, getChannelConnection } from '../utils/channel-connections';
import {
	buildCsatPromptMessage,
	CSAT_THANK_YOU_MESSAGE,
	getPostChatConfig,
	hasCsatBeenHandled,
	isCsatPending,
	parseCsatRating,
	type CsatConfig,
	type FollowUpConfig,
} from '../utils/csat';
import { buildIntentContext } from '../utils/intent-context';
import { ANYTHING_ELSE_QUESTION, endsWithFollowUpQuestion, isClosingRemark, isFollowUpDecline } from '../utils/closing-intent';
import { matchTriggerWords } from '../utils/trigger-words';
import { getTriggersAlertsConfig, type TriggersAlertsConfig } from '../utils/triggers-alerts';
import {
	CSAT_IDLE_PROMPT_MS,
	ESCALATION_CHECK_INTERVAL_MS,
	IDLE_TIMEOUT_MS,
	MAX_VISITOR_CONNECTIONS,
	MESSAGE_RATE_LIMIT_MAX,
	MESSAGE_RATE_LIMIT_RETRY_AFTER_SECONDS,
	MESSAGE_RATE_LIMIT_WINDOW_MS,
	TYPING_RATE_LIMIT_MS,
	DEFAULT_AGENT_DISPLAY_NAME,
	PlanLimitCodes,
} from '../lib/constants/chat-room.constants';
import { createReplacementConversation, getConversationMessages } from '../utils/conversations';
import { getStubWithLocationHint } from '../utils/do-location';
import { dispatchWebhookEventByTeam } from '../utils/webhook-dispatch';
import type { DoMessageWithAttachments, StoredDoAttachment, StoredDoMessage } from '../lib/types/do-message-sync.types';
import type {
	ConnectionLimitResult,
	ConversationResolvedPayload,
	MessageNotifyPayload,
	ParsedRestMessage,
	PresenceNotifyPayload,
	RateLimitResult,
	SessionAttachment,
	TypingNotifyPayload,
	FetchMessagesArgs,
	GroupedTeamWithPlanLimit,
} from '../lib/types/chat-room.types';
import type { AssignmentEvent } from '../lib/types/assignment-event.types';
import type { ChannelMeta } from '../lib/types/channel.types';
import type { ConversationTurnResult } from '../lib/types/escalation-detector.types';
import type { HandoverRequestOutcome } from '../utils/escalation';
import { type ConversationMemory, withFirstIngestionTimestamp } from '../lib/types/conversation-memory.types';
import type { ConversationLookupRecord, EscalationAssignmentMetadata, MessageRecord } from '../lib/types/supabase.types';
import type { SupabaseClient } from '@supabase/supabase-js';
import { createLogger, preview } from '../utils/logger';
import { stripEmDashes } from '../utils/text-style';
import { hasSubstantiveContent, isBareAgentRequest } from '../utils/agent-request-reason';

const log = createLogger('chat_room');

/**
 * The in-chat receipt for a ticket raised because nobody was available to take
 * the conversation.
 *
 * The reference (TKT-01007) is what the customer quotes back to support, so it
 * belongs in the message rather than only in the dashboard. `null` covers the
 * ticket insert having failed: the customer is still told their request is on
 * record — the conversation itself is in the dashboard either way — just
 * without a number to quote.
 *
 * No reply channel is named on purpose. A widget visitor usually has no email
 * on file (conversations.guest_email NULL), so "we'll get back to you by email"
 * was a promise the product could not keep.
 */
function buildTicketRaisedMessage(ticketNumber: string | null): string {
	const ticketPhrase = ticketNumber ? `support ticket ${ticketNumber}` : 'a support ticket';
	return `Our team isn't available right now.\n\nI've created ${ticketPhrase} and we'll get back to you shortly.\n\n${ANYTHING_ELSE_QUESTION}`;
}

/**
 * Nobody is available and this business has ticket creation switched off, so
 * there is no ticket to quote. The conversation stays in the team's Unassigned
 * inbox, which is what the customer is told — never that a ticket exists.
 */
function buildNoAgentsNoTicketMessage(): string {
	return `Our team isn't available right now.\n\nI've left your request in our team's inbox and they'll pick it up as soon as someone is free.\n\n${ANYTHING_ELSE_QUESTION}`;
}

/**
 * The customer asked for a person again while nobody is available and their
 * ticket is still open. The first notice already told them everything, so the
 * repeat acknowledges the ticket instead of pasting the same paragraph twice.
 */
function buildTicketAlreadyOpenMessage(ticketNumber: string | null): string {
	const ticketPhrase = ticketNumber ? `Support ticket ${ticketNumber}` : 'Your support ticket';
	return `${ticketPhrase} is already open and no agents are available right now. Our team will get back to you shortly.`;
}

/**
 * Asked when a customer says they want to complain, nobody is available to take
 * the chat, and they have not yet said what went wrong. Their reply is filed as
 * the complaint (see ChatRoom.handleBehaviourEscalation).
 */
const COMPLAINT_DETAILS_QUESTION =
	"I'm sorry to hear that. Could you tell me what happened? I'll pass the details on to our customer service team so they can look into it.";

/**
 * Asked when a customer asks for a person, nobody is available to take the chat,
 * and nothing they have said explains what they need. Their reply is filed as
 * the ticket's reason (see ChatRoom.maybeAskAgentRequestReason).
 */
const AGENT_REQUEST_REASON_QUESTION =
	"I'm sorry, none of our agents are available right now. What can I help you with? I'll pass the details on to our team so they can get back to you.";

/** How long after the question a reply still counts as its answer. */
const AGENT_REQUEST_REASON_WINDOW_MS = 30 * 60 * 1000;

/**
 * The in-chat notice for a handover to a live agent.
 *
 * A complaint (behaviour escalation) raises a ticket AND routes to a person —
 * so on that path the customer used to be told only about the person, and the
 * ticket existed with nobody having mentioned it. Announcing the reference here
 * is what makes it quotable; every other escalation path carries no ticket and
 * the message is exactly what it always was.
 *
 * Same two rules as buildTicketRaisedMessage: quote the reference, and name no
 * reply channel — a widget visitor usually has no email on file.
 */
function buildConnectingMessage(raisedTicket: EscalationAssignmentMetadata['raised_ticket']): string {
	const connecting = 'Connecting you with a support agent now. Please hold on...';
	if (!raisedTicket) return connecting;
	const ticketPhrase = raisedTicket.reference ? `support ticket ${raisedTicket.reference}` : 'a support ticket';
	return `I've logged this as ${ticketPhrase}.\n\n${connecting}`;
}

export class ChatRoom extends DurableObject {
	private readonly supabase: SupabaseClient;
	/** Sliding window of recent visitor message timestamps (capped at MESSAGE_RATE_LIMIT_MAX). */
	private messageTimestamps: number[] = [];
	/** In-memory cache to prevent redundant DO storage reads */
	private cachedConvId: string | null = null;
	private cachedTeamId: string | null = null;
	private cachedConversationMemory: ConversationMemory | null = null;
	private conversationMemoryDirty = false;
	/** Outbound channel address cache: undefined = not resolved yet, null = web/none. */
	private cachedChannelMeta: ChannelMeta | null | undefined = undefined;
	/** True while a no-answer ticket is being raised for this conversation. The
	 *  DB dedupe check is the real guard; this closes the window where two turns
	 *  of the same conversation overlap in one instance and both pass it. */
	private noAnswerTicketInFlight = false;
	/** Escalation trigger words cache (short TTL — dashboard edits should apply quickly). */
	private cachedTriggersAlerts: { config: TriggersAlertsConfig; fetchedAt: number } | null = null;
	/** Post-chat config (CSAT request + follow-up ladder) cache. Read on every
	 *  alarm AND every alarm reschedule, which is every message — far too often
	 *  for a round trip each time, and the value barely changes within one
	 *  conversation. */
	private cachedPostChat: { csat: CsatConfig; followUp: FollowUpConfig; fetchedAt: number } | null = null;

	constructor(ctx: DurableObjectState, env: Cloudflare.Env) {
		super(ctx, env);
		this.supabase = createSupabaseClient({
			SUPABASE_URL: env.SUPABASE_URL,
			SUPABASE_SERVICE_KEY: env.SUPABASE_SERVICE_KEY,
		});
		this.ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('ping', 'pong'));
	}

	/**
	 * Handle the fetch event.
	 * @param request - The request object.
	 * @returns - The response object.
	 */
	async fetch(request: Request): Promise<Response> {
		const url = new URL(request.url);
		const pathname = url.pathname;
		const searchParams = url.searchParams;
		const convId = searchParams.get('conversation_id') ?? this.extractConversationId(pathname);
		const teamId = searchParams.get('team_id') ?? '';
		const action = searchParams.get('action');
		const roleParam = url.searchParams.get('role') ?? MESSAGE_SENDER_TYPE.USER;
		if (!isConnectionRole(roleParam)) {
			return new Response('Invalid role', { status: 400 });
		}
		const role = roleParam;
		const messageIdFromPath = this.extractMessageId(pathname);

		if (messageIdFromPath && request.method === 'GET') {
			return await this.handleGetMessageFromDurableObject(request, {
				convId,
				messageId: buildMessageKey({ messageId: messageIdFromPath }),
			});
		}

		if (this.isMessagesPost(pathname, request.method)) {
			log.info('handle_post_message_in_durable_object', { fn: 'handlePostMessageInDurableObject', convId, teamId });
			if (!convId) {
				log.warn('conversation_id_is_required', { fn: 'handlePostMessageInDurableObject' });
				return Response.json({ error: 'conversation_id is required' }, { status: 400 });
			}

			const parsedBody = await this.parseRestMessageBody(request);
			if (!parsedBody.ok) {
				log.warn('invalid_body', { fn: 'handlePostMessageInDurableObject', error: parsedBody.error });
				return Response.json({ error: 'Invalid body format' }, { status: 400 });
			}

			// Trusted server-to-server ingest authenticates with the RC API key:
			// channel webhooks post on behalf of the customer (role USER, the
			// default), the dashboard backend posts bot messages (e.g. the
			// CSAT prompt on resolve) via the `sender: 'bot'` body field, and a
			// channel webhook posts a message the BUSINESS typed in the provider's
			// own app as `sender: 'agent'` + `fromChannel` (agent only with it).
			let auth: ChatAuthResult;
			if (isAuthorizedRcApiKey(request, this.env.RC_API_KEY)) {
				const role =
					parsedBody.data.sender === MESSAGE_SENDER_TYPE.BOT
						? MESSAGE_SENDER_TYPE.BOT
						: parsedBody.data.sender === MESSAGE_SENDER_TYPE.AGENT && parsedBody.data.fromChannel
							? MESSAGE_SENDER_TYPE.AGENT
							: MESSAGE_SENDER_TYPE.USER;
				log.info('trusted_server_ingest_rc_api_key', { fn: 'handlePostMessageInDurableObject', role });
				auth = { authorized: true, role };
			} else {
				auth = await authorizeChatRestRequest(this.env, this.supabase, request, convId, {
					agentId: parsedBody.data.agentId,
					roleHint: parsedBody.data.agentId ? MESSAGE_SENDER_TYPE.AGENT : MESSAGE_SENDER_TYPE.USER,
					write: true,
				});
				log.info('rest_request_authorized', { fn: 'handlePostMessageInDurableObject', auth });
				if (!auth.authorized) {
					log.warn('unauthorized', { fn: 'handlePostMessageInDurableObject', message: auth.message });
					return Response.json({ error: auth.message }, { status: auth.status });
				}
			}

			if (auth.role === MESSAGE_SENDER_TYPE.USER) {
				// Validate the rate limit
				const rateLimit = this.checkMessageRateLimit();
				if (!rateLimit.allowed) {
					log.warn('rate_limit_exceeded', { fn: 'handlePostMessageInDurableObject', rateLimit });
					return Response.json({ error: 'Rate limit exceeded', retry_after: rateLimit.retryAfter }, { status: 429 });
				}
			}

			// Terminal-status gate. A resolved conversation is closed for good, so a
			// customer message either answers the rating it asked for on its way out
			// or belongs to a NEW conversation. Deliberately the first thing that
			// happens after auth and BEFORE any write — no DO storage, no alarm, no
			// message row — so the closed conversation is left exactly as the team
			// left it. See utils/conversation-lifecycle.ts.
			if (auth.role === MESSAGE_SENDER_TYPE.USER) {
				const rerouted = await this.rerouteMessageIfConversationClosed({ convId, teamId, request, parsedBody });
				if (rerouted) {
					return rerouted;
				}
			}

			// Providers redeliver webhooks, sometimes twice at once. This room is
			// single-threaded per conversation, so remembering the last provider
			// message ids here drops the repeat — the first one is already being
			// handled. Only trusted channel posts carry an id.
			if (auth.role === MESSAGE_SENDER_TYPE.USER && parsedBody.data.externalMessageId) {
				const seen = (await this.ctx.storage.get<string[]>(DO_STORAGE_KEYS.recentExternalMessageIds)) ?? [];
				if (seen.includes(parsedBody.data.externalMessageId)) {
					log.info('duplicate_channel_message_dropped', {
						fn: 'handlePostMessageInDurableObject',
						status: 'skipped',
						convId,
						externalMessageId: parsedBody.data.externalMessageId,
					});
					return Response.json({ success: true, duplicate: true });
				}
				await this.ctx.storage.put(DO_STORAGE_KEYS.recentExternalMessageIds, [...seen.slice(-49), parsedBody.data.externalMessageId]);
			}

			await this.ensureConversationMeta(convId, teamId);

			const messageId = getUuidV7();

			// Receipt line: emitted synchronously, before the handler goes async, so
			// an inbound message is visible in the logs even if the pipeline behind
			// it stalls or throws. `content` is trimmed to a preview — the full body
			// lives in the message row, not the log stream.
			log.info('message_received', {
				fn: 'handlePostMessageInDurableObject',
				convId,
				teamId,
				messageId,
				sender: auth.role,
				channel: parsedBody.data.channelMeta?.channel ?? 'widget',
				contentLength: parsedBody.data.content?.length ?? 0,
				content: preview(parsedBody.data.content),
				hasAttachment: Boolean(parsedBody.data.file),
			});

			this.ctx.waitUntil(
				this.handlePostMessageInDurableObject({
					convId,
					teamId,
					messageId,
					parsedBody,
					auth,
				}),
			);

			return Response.json({
				ok: true,
				message_id: messageId,
				delivered: true,
				attachment: parsedBody.data.file?.name ?? null,
				content: parsedBody.data.content,
				sender: auth.role,
			});
		}

		if (this.isAgentMessageGet({ pathname, method: request.method, role: role as ConnectionRole })) {
			// GET /chat/{convId}/messages?limit=100&start_after=2026-06-22T12:00:00Z
			const auth = await authorizeChatMessageRead(this.env, this.supabase, request, convId);
			if (!auth.authorized) {
				return Response.json({ error: auth.message }, { status: auth.status });
			}
			if (auth.role !== MESSAGE_SENDER_TYPE.AGENT) {
				return Response.json({ error: 'Unauthorized' }, { status: 401 });
			}
			const limit = Math.min(Number(url.searchParams.get('limit') ?? 100), 100);
			const startAfter = url.searchParams.get('start_after');
			const messages = await this.getMessagesForConversationForAgent({ convId, teamId, limit, startAfter });
			return Response.json({ ok: true, messages });
		}

		if (action === 'notify_message' && request.method === 'POST') {
			return await this.handleNotifyMessage(request, convId);
		}

		if (action === 'notify_agent_assigned' && request.method === 'POST') {
			return await this.handleNotifyAgentAssigned(request, convId);
		}

		if (request.method === 'POST' && pathname.endsWith('/assignment-event')) {
			return await this.handleAssignmentEvent(request, convId);
		}

		if (request.method === 'POST' && pathname.endsWith('/agent-presence')) {
			return await this.handleAgentPresenceEvent(request, convId);
		}

		if (request.method === 'POST' && pathname.endsWith('/agent-released')) {
			return await this.handleAgentReleasedEvent(request, convId);
		}

		if (action === 'list_messages' && request.method === 'GET') {
			return await this.handleListMessages(request, convId);
		}

		if (request.headers.get('upgrade') !== 'websocket') {
			return new Response('Not Found', { status: 404 });
		}

		const agentId = url.searchParams.get('agent_id') ?? undefined;
		const visitorId = url.searchParams.get('visitor_id') ?? 'anonymous';
		// Visitor WebSockets require a signed session token; the token is authoritative.
		if (role === MESSAGE_SENDER_TYPE.USER) {
			const sessionToken = url.searchParams.get('session_token');
			if (!sessionToken) {
				log.error('visitor_session_token_not_found');
				return new Response('Unauthorized', { status: 401 });
			}

			const verifiedToken = await verifySessionToken(sessionToken, this.env.WIDGET_SESSION_SECRET);
			if (!verifiedToken) {
				log.warn('invalid_visitor_token');
				return new Response('Unauthorized', { status: 401 });
			}

			if (verifiedToken.conversation_id !== convId) {
				log.warn('token_conversation_id_mismatch');
				return new Response('Unauthorized', { status: 401 });
			}

			if (!verifiedToken.widget_token) {
				log.warn('token_widget_token_missing');
				return new Response('Unauthorized', { status: 401 });
			}

			if (verifiedToken.team_id !== teamId) {
				log.warn('token_team_id_mismatch');
				return new Response('Unauthorized', { status: 401 });
			}
		}

		const connectionLimit = this.checkConnectionLimit(role);
		if (!connectionLimit.allowed) {
			log.warn('too_many_active_connections', { role, visitorId, convId, agentId });
			return Response.json({ error: 'Too many active connections', max_connections: MAX_VISITOR_CONNECTIONS }, { status: 429 });
		}

		const { 0: client, 1: server } = new WebSocketPair();
		this.ctx.acceptWebSocket(server);

		let agentName: string | undefined;
		if (role === MESSAGE_SENDER_TYPE.AGENT && agentId) {
			agentName = await getAgentDisplayName(this.supabase, agentId);
		}

		server.serializeAttachment({
			visitorId,
			role,
			convId,
			agentId,
			agentName,
			lastSeenAt: Date.now(),
			teamId,
		} satisfies SessionAttachment);
		await this.ensureConversationMeta(convId, teamId);

		return new Response(null, { status: 101, webSocket: client });
	}

	/**
	 * Handle the alarm event.
	 * @returns - The void.
	 */
	async alarm(): Promise<void> {
		log.info('alarm_triggered');
		const now = Date.now();
		const lastTypingAt = (await this.ctx.storage.get<number>(DO_STORAGE_KEYS.lastTypingAt)) ?? 0;
		const { followUp } = await this.getPostChatConfigCached();

		if (followUp.enabled && lastTypingAt > 0) {
			// STAGE 1 — the nudge. The customer has gone quiet mid-chat; ask once
			// whether anything is still open before winding the session down.
			if (now >= lastTypingAt + followUp.nudgeAfterSeconds * 1000) {
				await this.maybeSendFollowUpNudge(followUp);
			}

			// STAGE 2 — the close, timed from the NUDGE. Re-read: stage 1 may have
			// just written it. `lastTypingAt <= nudgeSentAt` is the "they never
			// answered" test — a customer who did reply resets the ladder on their
			// own message, and this guard covers the race where that lands between
			// the two stages.
			const nudgeSentAt = (await this.ctx.storage.get<number>(DO_STORAGE_KEYS.followUpNudgeSentAt)) ?? 0;
			if (nudgeSentAt > 0 && lastTypingAt <= nudgeSentAt && now >= nudgeSentAt + followUp.endAfterNudgeSeconds * 1000) {
				await this.endSessionAfterFollowUp();
			}
		} else if (lastTypingAt > 0 && now >= lastTypingAt + this.csatIdlePromptMs()) {
			// Ladder off → the original behaviour: the CSAT check runs on its own
			// idle window and the close is left to the idle timeout below. An
			// AI-only conversation quiet for CSAT_IDLE_PROMPT_MS is over in
			// practice, and this is the last moment the customer's widget is
			// plausibly still open. The questionnaire goes first so CSAT stays
			// the last message.
			await this.maybeSendEndingQuestionnaire();
			await this.maybeSendIdleCsatPrompt();
		}

		// The backstop, in both modes: a conversation nothing above closed —
		// because the ladder is off, because a human owns it, or because a CSAT
		// request is still waiting on an answer — ends here.
		if (lastTypingAt > 0 && now >= lastTypingAt + IDLE_TIMEOUT_MS) {
			log.info('idle_timeout_triggered', {
				fn: 'alarm',
				at: new Date(now).toISOString(),
				lastTypingAt: new Date(lastTypingAt).toISOString(),
			});
			await this.handleIdleTimeout();
		}

		const escalation = await this.getDoEscalationState();
		const nextEscalationCheck = await this.ctx.storage.get<number>(DO_STORAGE_KEYS.nextEscalationCheck);

		if (escalation && nextEscalationCheck && now >= nextEscalationCheck) {
			log.info('escalation_check_triggered', {
				fn: 'alarm',
				at: new Date(now).toISOString(),
				nextEscalationCheck: new Date(nextEscalationCheck).toISOString(),
			});
			await this.handleEscalationCheck();
		}

		log.info('scheduling_next_alarm', { fn: 'alarm' });
		await this.scheduleNextAlarm();
	}

	/**
	 * Handle the message from the WebSocket.
	 * @param ws - The WebSocket.
	 * @param message - The message.
	 * @returns - The void.
	 */
	async webSocketMessage(ws: WebSocket, message: string | ArrayBuffer): Promise<void> {
		const raw = typeof message === 'string' ? message : new TextDecoder().decode(message);
		log.info('socket_message_received', { raw });
		await this.onMessage(ws, raw);
	}

	/**
	 * Handle the close event from the WebSocket.
	 * @param ws - The WebSocket.
	 * @param code - The code.
	 * @param reason - The reason.
	 * @param wasClean - Whether the connection was clean.
	 * @returns - The void.
	 */
	async webSocketClose(ws: WebSocket, code: number, reason: string, wasClean: boolean): Promise<void> {
		log.info('session_closed', { code, clean: wasClean, reason: reason || 'none', active: this.ctx.getWebSockets().length });

		const session = ws.deserializeAttachment() as SessionAttachment | null;
		if (!session) {
			log.warn('session_not_found');
			return;
		}

		const { convId, visitorId, role, agentId, agentName } = session;

		let typingPayload: TypingNotifyPayload = {
			type: 'typing',
			conversationId: convId,
			is_typing: false,
			sender_type: role,
		};

		if (role === MESSAGE_SENDER_TYPE.USER) {
			typingPayload = {
				...typingPayload,
				visitor_id: visitorId,
			};
		} else if (role === MESSAGE_SENDER_TYPE.AGENT && agentId) {
			typingPayload = {
				...typingPayload,
				agent_id: agentId,
				agent_name: agentName ?? DEFAULT_AGENT_DISPLAY_NAME,
			};
		}

		// Broadcast the typing payload to all connected clients
		this.broadcast(typingPayload);

		// Broadcast the presence payload to all connected clients
		const presencePayload: PresenceNotifyPayload = {
			type: 'presence',
			conversationId: convId,
			status: 'offline',
			sender_type: role,
			visitor_id: visitorId,
			agent_id: agentId,
		};

		// Broadcast the presence payload to all connected clients
		this.broadcast(presencePayload);

		if (role === MESSAGE_SENDER_TYPE.USER) {
			await this.forwardUserTypingToAssignedAgent(convId, visitorId, false);
		}
	}

	/**
	 * Handle the error from the WebSocket.
	 * @param ws - The WebSocket.
	 * @param error - The error.
	 * @returns - The void.
	 */
	async webSocketError(ws: WebSocket, error: unknown): Promise<void> {
		log.error('socket_error', { error });
	}

	/**
	 * Handle the incoming message from the WebSocket.
	 * @param sender - The WebSocket sender.
	 * @param raw - The raw message.
	 * @returns - The void.
	 */
	private async onMessage(sender: WebSocket, raw: string): Promise<void> {
		log.info('on_message', { raw });
		let session: SessionAttachment | undefined;
		try {
			session = (await sender.deserializeAttachment()) as SessionAttachment;
		} catch (error) {
			log.error('deserialize_attachment_failed', { error });
			return;
		}
		if (!session) {
			log.error('session_not_found');
			return;
		}
		log.info('session_deserialized', { session });
		const { convId, visitorId, role } = session;
		let msg: any;
		try {
			msg = JSON.parse(raw);
		} catch {
			sender.send(JSON.stringify({ type: 'error', message: 'Invalid JSON' }));
			return;
		}

		switch (msg.type) {
			// ── Messages are sent via REST POST /chat/{convId}/messages ────────────────────────
			case 'message':
				sender.send(JSON.stringify({ type: 'error', message: 'Send messages via REST API' }));
				break;

			// ── Typing indicator ──────────────────────────────────────────────
			case 'typing': {
				const isTyping = msg.is_typing ?? msg.typing ?? true;

				if (isTyping) {
					const now = Date.now();
					const lastTypingAt = session.lastTypingAt ?? 0;
					if (now - lastTypingAt < TYPING_RATE_LIMIT_MS) {
						break;
					}
					sender.serializeAttachment({ ...session, lastTypingAt: now, lastSeenAt: Date.now() });
					await this.ctx.storage.put(DO_STORAGE_KEYS.lastTypingAt, now);
					// The customer is back — a pending "we'll close this" is off, and a
					// later silence earns a fresh nudge. An agent typing changes
					// nothing: the ladder only ever runs on AI-only conversations.
					if (role === MESSAGE_SENDER_TYPE.USER) {
						await this.resetFollowUpLadder();
					}
					await this.scheduleNextAlarm();
				}

				const payload: TypingNotifyPayload = {
					type: 'typing',
					conversationId: convId,
					is_typing: Boolean(isTyping),
					sender_type: role,
				};

				if (role === MESSAGE_SENDER_TYPE.USER) {
					payload.visitor_id = visitorId;
				} else if (role === MESSAGE_SENDER_TYPE.AGENT && session.agentId) {
					payload.agent_id = session.agentId;
					payload.agent_name = session.agentName ?? DEFAULT_AGENT_DISPLAY_NAME;
				}

				this.broadcast(payload, sender);

				if (role === MESSAGE_SENDER_TYPE.USER) {
					// Forward the user typing to the assigned agent
					log.info('forwarding_user_typing_to_assigned_agent', { convId, visitorId, isTyping: Boolean(isTyping) });
					await this.forwardUserTypingToAssignedAgent(convId, visitorId, Boolean(isTyping));
				}
				break;
			}

			// ── Agent read receipt ────────────────────────────────────────────
			case 'read': {
				// Broadcast the read receipt to all connected clients
				this.broadcast(
					{
						type: 'read',
						message_id: msg.message_id,
						conversationId: convId,
					},
					sender,
				);
				break;
			}

			default:
				sender.send(JSON.stringify({ type: 'error', message: 'Unknown type' }));
		}
	}

	/**
	 * Handle the GET request to the /chat/{convId}/messages/{messageId} endpoint in the Durable Object.
	 * @param request - The request object.
	 * @param convId - The conversation ID.
	 * @param messageId - The message ID.
	 * @returns - The response.
	 */
	private async handleGetMessageFromDurableObject(
		request: Request,
		{
			convId,
			messageId,
		}: {
			convId: string;
			messageId: string;
		},
	): Promise<Response> {
		try {
			if (!convId || !messageId) {
				log.warn('conversation_id_and_message_id_are_required');
				return Response.json({ error: 'conversation_id and message_id are required' }, { status: 400 });
			}

			// Trusted server-to-server reads (dashboard backend) authenticate with the
			// RC API key; visitors/agents must pass the regular chat read auth.
			if (!isAuthorizedRcApiKey(request, this.env.RC_API_KEY)) {
				const auth = await authorizeChatMessageRead(this.env, this.supabase, request, convId);
				if (!auth.authorized) {
					log.warn('unauthorized_access_to_message', { reason: auth.message });
					return Response.json({ error: auth.message }, { status: auth.status });
				}
			}
			log.info('fetching_message_in_durable_object', { convId, messageId });
			const entries = await this.ctx.storage.list({ prefix: messageId });
			if (entries.size === 0) {
				log.warn('message_not_found_message_size_0', { messageId, convId });
				return Response.json({ error: 'Message not found' }, { status: 404 });
			}

			const base = this.env.R2_PUBLIC_URL?.replace(/\/$/, '') ?? '';
			let message: StoredDoMessage | null = null;
			const attachments: Array<StoredDoAttachment & { url: string }> = [];
			for (const [key, value] of entries.entries()) {
				try {
					if (isMessageStorageKey(key)) {
						message = JSON.parse(value as string) as StoredDoMessage;
					} else if (isAttachmentStorageKey(key)) {
						const attachment = JSON.parse(value as string) as StoredDoAttachment;
						const filePath = attachment.file_path?.replace(/^\/+/, '') ?? '';
						attachments.push({ ...attachment, url: base ? `${base}/${filePath}` : filePath });
					}
				} catch {
					continue;
				}
			}
			if (!message || message.conversation_id !== convId) {
				log.warn('message_not_found_message_is_null', { messageId, convId });
				return Response.json({ error: 'Message not found' }, { status: 404 });
			}

			// Human-agent messages carry the agent's display name so the widget
			// can label the sender instead of showing the bot name.
			let sender: { name: string } | null = null;
			if (message.sender_type === MESSAGE_SENDER_TYPE.AGENT && message.sender_id) {
				sender = { name: await getAgentDisplayName(this.supabase, message.sender_id) };
			}

			return Response.json({ ok: true, message: { ...message, message_attachments: attachments, sender } });
		} catch (error) {
			log.error('get_message_from_durable_object_failed', { error });
			return Response.json({ error: 'Internal server error' }, { status: 500 });
		}
	}

	/**
	 * Handle the POST request to the /chat/{convId}/messages endpoint in the Durable Object.
	 * @param convId - The conversation ID.
	 * @param teamId - The team ID.
	 * @param messageId - The message ID.
	 * @param parsedBody - The parsed body of the request.
	 * @param auth - The authentication result.
	 * @returns - The response.
	 */
	private async handlePostMessageInDurableObject({
		convId,
		teamId,
		messageId,
		parsedBody,
		auth,
	}: {
		convId: string;
		teamId: string;
		messageId: string;
		parsedBody: { ok: true; data: ParsedRestMessage };
		auth: ChatAuthResult;
	}): Promise<void> {
		try {
			const metadataId = this.env.TEAM_METADATA?.idFromName(teamId);
			const teamMetadataDOStub = this.env.TEAM_METADATA?.get(metadataId!);
			if (!teamMetadataDOStub) {
				log.warn('team_metadata_durable_object_not_found', { fn: 'handlePostMessageInDurableObject', teamId });
				return;
			}

			const { content, file } = parsedBody.data;
			if (!content.trim() && !file) {
				log.warn('content_or_file_is_required', { fn: 'handlePostMessageInDurableObject' });
				return;
			}

			if (parsedBody.data.channelMeta) {
				// Remember the conversation's outbound channel address so agent/bot/
				// system replies can be pushed back out to the provider.
				await this.ctx.storage.put(DO_STORAGE_KEYS.channelMeta, parsedBody.data.channelMeta);
				this.cachedChannelMeta = parsedBody.data.channelMeta;
			}

			log.info('message_id', { fn: 'handlePostMessageInDurableObject', messageId });
			const timestamp = Date.now();
			const messageContent = parsedBody.data.content;
			const senderId = auth.authorized && auth.role === MESSAGE_SENDER_TYPE.USER ? null : parsedBody.data.agentId;
			// Typed by the business in the provider's own app (e.g. Telegram on
			// the owner's phone) — only ever on a trusted agent post.
			const fromNativeApp = auth.authorized && auth.role === MESSAGE_SENDER_TYPE.AGENT && parsedBody.data.fromChannel === true;
			const message: StoredDoMessage = {
				id: messageId,
				conversation_id: convId, // Always create conversation id in the Durable Object
				content: messageContent,
				sender_type: auth.authorized ? auth.role : MESSAGE_SENDER_TYPE.USER,
				created_at: timestamp,
				sender_id: senderId,
				...(fromNativeApp
					? { is_from_native_app: true, metadata: parsedBody.data.aiPaused ? { aiPaused: true } : {} }
					: {}),
			};
			const messageKey = buildMessageKey({ messageId });
			log.info('message_key', { fn: 'handlePostMessageInDurableObject', messageKey });
			// Customer webhooks for a message typed into the WEB WIDGET. Channel messages
			// (they carry channelMeta) are announced by utils/channel-ingest.ts, which also
			// knows whether it created the contact and conversation — so skip them here or
			// every Instagram DM would fire twice. Decided BEFORE the put below: "first
			// message" means the one that is about to be stored.
			const isWidgetVisitorMessage = auth.authorized && auth.role === MESSAGE_SENDER_TYPE.USER && !parsedBody.data.channelMeta;
			const firstWidgetMessage = isWidgetVisitorMessage ? await this.claimConversationCreatedWebhook() : false;
			await this.ctx.storage.put(messageKey, JSON.stringify(message));
			log.info('saved_message_to_durable_object_with_key', { fn: 'handlePostMessageInDurableObject', messageKey, message });

			let attachment = null;
			if (file) {
				try {
					attachment = await justUploadMessageAttachment(this.env, {
						teamId: teamId,
						conversationId: convId,
						messageId: messageId,
						file,
					});
				} catch (error) {
					log.warn('save_attachment_failed', { fn: 'handlePostMessageInDurableObject', convId, error });
					return;
				}
				if (!attachment) {
					log.warn('save_attachment_failed', { fn: 'handlePostMessageInDurableObject', convId });
					return;
				}
				const attachmentKey = buildAttachmentKey({ messageId: messageId, attachmentId: attachment.id });
				await this.ctx.storage.put(attachmentKey, JSON.stringify(attachment));
				log.info('saved_attachment_to_durable_object_with_key', {
					fn: 'handlePostMessageInDurableObject',
					attachmentKey,
					attachment,
				});
			}

			this.ctx.waitUntil(
				writeThroughDoMessageToSupabase(this.supabase, message, attachment).catch((error) => {
					log.error('write_through_to_supabase_failed', { fn: 'handlePostMessageInDurableObject', messageId, error });
				}),
			);

			if (isWidgetVisitorMessage) {
				this.announceWidgetMessage({ convId, teamId, content: messageContent, firstMessage: firstWidgetMessage });
			}

			if (auth.authorized && auth.role === MESSAGE_SENDER_TYPE.USER) {
				// A posted message is activity, whether or not a typing frame
				// preceded it — channels like WhatsApp send no typing at all. Both
				// the idle clock and the follow-up ladder key off this.
				// A comment or story is not a chat: it never gets the follow-up nudge or a
				// rating request (both would be posted publicly under the customer's
				// comment), so it keeps no idle clock at all.
				const surfaceKind = await this.publicSurfaceKind(convId);
				const publicSurface = surfaceKind !== null;
				if (!publicSurface) {
					await this.ctx.storage.put(DO_STORAGE_KEYS.lastTypingAt, Date.now());
					await this.resetFollowUpLadder();
				}
				if (surfaceKind === 'comment') {
					// An agent's reply auto-resolves the comment; this stamp lets that
					// close see a newer comment and stand down (deliverAgentReplyToChannel).
					await this.ctx.storage.put(DO_STORAGE_KEYS.lastCommentInboundAt, Date.now());
				}

				/**
				 * Route the user message to the assigned agent.
				 */
				log.info('routing_user_message_to_assigned_agent', { fn: 'handlePostMessageInDurableObject', convId });
				const userMessage = content || file?.name || '';
				const result = await this.routeUserMessageToAssignedAgent({
					convId,
					userMessage,
					// Bare id, not the storage key — the dashboard fetches /messages/{id}
					messageId: messageId,
					teamId: teamId,
				});
				if (!result) {
					log.warn('route_user_message_to_assigned_agent_failed', { fn: 'handlePostMessageInDurableObject', convId });
					return;
				}

				// The customer signed off — ask for the rating now, while they are
				// still here, rather than three minutes into an empty widget. Runs
				// after the reply above so the CSAT request lands beneath it, and
				// off the response path so it costs the customer no latency.
				if (!publicSurface) {
					this.ctx.waitUntil(this.maybeSendClosingCsatPrompt(convId, userMessage));
				}

				await this.scheduleNextAlarm();
			}

			if (auth.authorized && auth.role !== MESSAGE_SENDER_TYPE.USER) {
				/**
				 * Agent replies and trusted bot messages (e.g. the CSAT prompt sent on
				 * resolve): push the message frame to the visitor's widget socket(s),
				 * fan out to the team's dashboards (receivers dedupe by message id),
				 * and deliver to the conversation's external channel when it has one.
				 */
				log.info('message_sent', {
					fn: 'handlePostMessageInDurableObject',
					convId,
					messageId,
					sender: auth.role,
					contentLength: messageContent?.length ?? 0,
					content: preview(messageContent),
				});
				this.notifyNewMessage({
					message_id: messageId,
					conversationId: convId,
				});
				this.broadcastMessageToTeamAgents(convId, messageId, auth.role, teamId || undefined);
				if (fromNativeApp) {
					// Already in the customer's chat — the business sent it there
					// from their own device. Delivering it again would duplicate it.
					log.info('channel_delivery_skipped_native_app_message', {
						fn: 'handlePostMessageInDurableObject',
						status: 'skipped',
						convId,
						messageId,
					});
				} else if (auth.role === MESSAGE_SENDER_TYPE.AGENT) {
					// A person's own reply. On a comment this is the one message that
					// goes out publicly, and once it is posted the comment closes itself.
					this.deliverAgentReplyToChannel(convId, messageContent, { teamId: teamId || auth.teamId || '', agentId: auth.agentId ?? null });
				} else {
					this.deliverToChannel(convId, messageContent, 'automated');
				}
			}
			return;
		} catch (error) {
			log.error('post_message_in_durable_object_failed', { fn: 'handlePostMessageInDurableObject', error });
			throw new Error('Internal server error');
		}
	}

	/**
	 * Claim the one-time `conversation.created` announcement for a web-widget
	 * conversation. True only when no visitor message has been stored yet, i.e. the
	 * message about to be stored is the first. A conversation that already had
	 * visitor messages before this was deployed is marked silently, so it never
	 * announces itself retroactively. Bot/system messages (a greeting) don't count.
	 */
	private async claimConversationCreatedWebhook(): Promise<boolean> {
		if (await this.ctx.storage.get(DO_STORAGE_KEYS.webhookConversationCreatedSent)) return false;
		const stored = await this.ctx.storage.list<string>({ prefix: 'message:', limit: 50 });
		let priorVisitorMessage = false;
		for (const [key, value] of stored) {
			if (!isMessageStorageKey(key)) continue;
			try {
				const parsed = typeof value === 'string' ? (JSON.parse(value) as { sender_type?: string }) : null;
				if (parsed?.sender_type === MESSAGE_SENDER_TYPE.USER) {
					priorVisitorMessage = true;
					break;
				}
			} catch {
				/* unreadable row — not evidence of a prior visitor message */
			}
		}
		await this.ctx.storage.put(DO_STORAGE_KEYS.webhookConversationCreatedSent, true);
		return !priorVisitorMessage;
	}

	/**
	 * Fire `message.received` (and, for the first message, `conversation.created`)
	 * for a web-widget visitor. Off the response path: a webhook can never delay
	 * or break a customer's message. contactId is read lazily, so a team with no
	 * webhooks pays nothing for it, and is null until the visitor's details are on file.
	 */
	private announceWidgetMessage({
		convId,
		teamId,
		content,
		firstMessage,
	}: {
		convId: string;
		teamId: string;
		content: string;
		firstMessage: boolean;
	}): void {
		const contactId = async (): Promise<string | null> => (await getConversationById(this.supabase, convId).catch(() => null))?.contact_id ?? null;
		this.ctx.waitUntil(
			Promise.all([
				firstMessage
					? dispatchWebhookEventByTeam(this.env, teamId, 'conversation.created', async () => ({
							conversationId: convId,
							contactId: await contactId(),
							channel: 'web',
						}))
					: Promise.resolve(),
				dispatchWebhookEventByTeam(this.env, teamId, 'message.received', async () => ({
					conversationId: convId,
					contactId: await contactId(),
					channel: 'web',
					content,
				})),
			]),
		);
	}

	/** Fire `lead.created` for a contact this conversation just brought into existence. */
	private announceLeadCreated(convId: string, teamId: string, contactId: string, details: { name?: string | null; email?: string | null; phone?: string | null }): void {
		this.ctx.waitUntil(
			dispatchWebhookEventByTeam(this.env, teamId, 'lead.created', {
				contactId,
				conversationId: convId,
				channel: this.cachedChannelMeta?.channel ?? 'web',
				name: details.name ?? null,
				email: details.email ?? null,
				phone: details.phone ?? null,
			}),
		);
	}

	/**
	 * Enforce the terminal 'resolved' status for one inbound customer message.
	 *
	 * Returns null when the message may proceed against THIS conversation —
	 * either it is still live, or it is the answer to a CSAT request that is
	 * still inside its reply window (the one thing a closed conversation still
	 * accepts, because the rating belongs to the chat being rated).
	 *
	 * Otherwise the conversation is finished: a successor conversation is opened
	 * for the same customer, the message is forwarded into it through the normal
	 * ingest path — so it gets the full pipeline: persistence, dashboard frames,
	 * escalation, AI reply — and the response tells the widget which conversation
	 * it is now in, with a session token addressing it. The resolved conversation
	 * is not read for routing, not written to, and not reopened.
	 *
	 * A conversation row we cannot read at all (deleted, or a transient Supabase
	 * failure — getConversationById returns null for both) is left to the normal
	 * path: losing a live chat to a blip is worse than one message landing in a
	 * conversation that turns out to be closed.
	 */
	private async rerouteMessageIfConversationClosed({
		convId,
		teamId,
		request,
		parsedBody,
	}: {
		convId: string;
		teamId: string;
		request: Request;
		parsedBody: { ok: true; data: ParsedRestMessage };
	}): Promise<Response | null> {
		let conversation: ConversationLookupRecord | null;
		try {
			conversation = await getConversationById(this.supabase, convId);
		} catch (error) {
			log.error('closed_conversation_check_failed', { fn: 'rerouteMessageIfConversationClosed', convId, error });
			return null;
		}
		if (!conversation) {
			return null;
		}

		const messageText = parsedBody.data.content?.trim() || parsedBody.data.file?.name || '';
		const routing = classifyCustomerMessage(conversation, messageText);
		if (routing !== 'new_conversation') {
			return null;
		}

		// Past this point the conversation is known to be closed. Every failure
		// below answers with an error rather than returning null: falling back to
		// the normal path would write into the conversation this gate exists to
		// protect.
		try {
			const replacementConvId = await this.resolveReplacementConversationId(conversation);
			if (!replacementConvId) {
				// No successor could be opened. Refusing is the only correct answer:
				// writing into the closed conversation is exactly what this gate
				// exists to prevent, and the widget surfaces the send failure.
				log.error('replacement_conversation_unavailable', { fn: 'rerouteMessageIfConversationClosed', convId });
				return Response.json({ error: 'This conversation is closed. Please start a new chat.' }, { status: 409 });
			}

			const forwarded = await this.forwardMessageToConversation({
				conversationId: replacementConvId,
				teamId: teamId || conversation.team_id,
				parsedBody,
			});
			if (!forwarded) {
				log.error('forward_to_replacement_conversation_failed', {
					fn: 'rerouteMessageIfConversationClosed',
					convId,
					replacementConvId,
				});
				return Response.json({ error: 'This conversation is closed. Please start a new chat.' }, { status: 409 });
			}

			const payload = (await forwarded.json().catch(() => null)) as Record<string, unknown> | null;
			// The successor may itself have been resolved in the meantime and
			// rerouted again; its response is authoritative about where the message
			// actually landed.
			const landedConvId = typeof payload?.conversation_id === 'string' ? payload.conversation_id : replacementConvId;
			const sessionToken = await this.mintRotatedSessionToken(request, landedConvId, conversation.team_id);

			log.info('closed_conversation_message_rerouted', {
				fn: 'rerouteMessageIfConversationClosed',
				convId,
				status: conversation.status,
				newConversationId: landedConvId,
				rotatedSession: Boolean(sessionToken),
			});

			return Response.json(
				{
					...(payload ?? {}),
					conversation_id: landedConvId,
					previous_conversation_id: convId,
					conversation_rotated: true,
					...(sessionToken ? { session_token: sessionToken } : {}),
				},
				{ status: forwarded.status },
			);
		} catch (error) {
			log.error('reroute_to_new_conversation_failed', { fn: 'rerouteMessageIfConversationClosed', convId, error });
			return Response.json({ error: 'This conversation is closed. Please start a new chat.' }, { status: 503 });
		}
	}

	/**
	 * The conversation that succeeds this closed one, created on first use and
	 * remembered in DO storage afterwards.
	 *
	 * The memo is what makes this safe against a client that never picks the new
	 * id up (an old widget build, a customer whose tab kept the stale session)
	 * and against two messages racing in together: every later message for the
	 * closed conversation lands in the same successor instead of opening one
	 * conversation per message.
	 */
	private async resolveReplacementConversationId(conversation: ConversationLookupRecord): Promise<string | null> {
		const stored = await this.ctx.storage.get<string>(DO_STORAGE_KEYS.replacementConvId);
		if (stored) {
			return stored;
		}
		try {
			const replacementConvId = await createReplacementConversation(this.env, conversation);
			await this.ctx.storage.put(DO_STORAGE_KEYS.replacementConvId, replacementConvId);
			log.info('replacement_conversation_created', {
				fn: 'resolveReplacementConversationId',
				convId: conversation.id,
				replacementConvId,
			});
			return replacementConvId;
		} catch (error) {
			log.error('create_replacement_conversation_failed', { fn: 'resolveReplacementConversationId', convId: conversation.id, error });
			return null;
		}
	}

	/**
	 * Post the customer's message into another conversation's ChatRoom through
	 * the ordinary REST ingest, authenticated as a trusted server call. Going
	 * through the front door (rather than writing the row here) is what gives the
	 * new conversation the whole pipeline — storage, live frames, escalation, the
	 * AI reply — with no second implementation to keep in step.
	 */
	private async forwardMessageToConversation({
		conversationId,
		teamId,
		parsedBody,
	}: {
		conversationId: string;
		teamId: string;
		parsedBody: { ok: true; data: ParsedRestMessage };
	}): Promise<Response | null> {
		const apiKey = this.env.RC_API_KEY;
		if (typeof apiKey !== 'string' || apiKey.trim() === '') {
			log.error('rc_api_key_missing_cannot_forward', { fn: 'forwardMessageToConversation', conversationId });
			return null;
		}
		const namespace = this.env.CHAT_ROOM;
		if (!namespace) {
			log.error('chat_room_namespace_unavailable', { fn: 'forwardMessageToConversation', conversationId });
			return null;
		}

		const url = new URL(`https://chat.internal/chat/${conversationId}/messages`);
		url.searchParams.set('conversation_id', conversationId);
		url.searchParams.set('team_id', teamId);

		const headers = new Headers({ [RC_API_KEY_HEADER]: apiKey });
		let body: BodyInit;
		if (parsedBody.data.file) {
			const form = new FormData();
			form.append('file', parsedBody.data.file);
			if (parsedBody.data.content) {
				form.append('content', parsedBody.data.content);
			}
			// Content-Type is left to FormData so the multipart boundary is correct.
			body = form;
		} else {
			headers.set('Content-Type', 'application/json');
			body = JSON.stringify({
				content: parsedBody.data.content,
				...(parsedBody.data.channelMeta ? { channelMeta: parsedBody.data.channelMeta } : {}),
			});
		}

		try {
			const room = getStubWithLocationHint(namespace, namespace.idFromName(conversationId), this.env);
			return await room.fetch(new Request(url.toString(), { method: 'POST', headers, body }));
		} catch (error) {
			log.error('forward_message_failed', { fn: 'forwardMessageToConversation', conversationId, error });
			return null;
		}
	}

	/**
	 * Re-mint the visitor's session token against the conversation their message
	 * actually landed in. Without it the widget would keep addressing the closed
	 * conversation: the ChatRoom WebSocket requires token.conversation_id to
	 * equal the room being joined, so the customer would never see the reply.
	 * Same visitor id and widget token — same person, new thread.
	 *
	 * Returns null for callers with no session token of their own (a channel
	 * webhook or the dashboard posting server-to-server), which need none.
	 */
	private async mintRotatedSessionToken(request: Request, conversationId: string, teamId: string): Promise<string | null> {
		try {
			const authorization = request.headers.get('Authorization') ?? '';
			const bearer = authorization.startsWith('Bearer ') ? authorization.slice('Bearer '.length).trim() : '';
			const token = bearer || new URL(request.url).searchParams.get('session_token')?.trim() || '';
			if (!token) {
				return null;
			}
			const verified = await verifySessionToken(token, this.env.WIDGET_SESSION_SECRET);
			if (!verified) {
				return null;
			}
			return await createSessionToken({
				secret: this.env.WIDGET_SESSION_SECRET,
				payload: {
					conversation_id: conversationId,
					widget_token: verified.widget_token,
					role: MESSAGE_SENDER_TYPE.USER,
					exp: expireDate(SESSION_TOKEN_TTL_SECONDS),
					visitor_id: verified.visitor_id,
					team_id: teamId || verified.team_id,
				},
			});
		} catch (error) {
			log.error('mint_rotated_session_token_failed', { fn: 'mintRotatedSessionToken', conversationId, error });
			return null;
		}
	}

	/**
	 * Parse the request body and return the parsed data.
	 * @param request - The request object.
	 * @returns The parsed data.
	 */
	private async parseRestMessageBody(request: Request): Promise<{ ok: true; data: ParsedRestMessage } | { ok: false; error: string }> {
		const contentType = request.headers.get('Content-Type') ?? '';

		if (contentType.includes('multipart/form-data')) {
			let form: FormData;
			try {
				form = await request.formData();
			} catch {
				return { ok: false, error: 'Invalid form data' };
			}

			const agentIdField = form.get('agentId');
			const contentField = form.get('content');
			const fileField = form.get('file');
			const agentId = typeof agentIdField === 'string' && agentIdField.trim() ? agentIdField.trim() : undefined;
			const content = typeof contentField === 'string' ? contentField : '';
			const file = fileField instanceof File && fileField.size > 0 ? fileField : null;

			return { ok: true, data: { content, file, agentId } };
		}

		let body: { content?: string; agentId?: string; channelMeta?: unknown; externalMessageId?: unknown; sender?: string; fromChannel?: unknown; aiPaused?: unknown };
		try {
			body = (await request.json()) as typeof body;
		} catch {
			return { ok: false, error: 'Invalid JSON' };
		}

		return {
			ok: true,
			data: {
				content: typeof body.content === 'string' ? body.content : '',
				file: null,
				agentId: typeof body.agentId === 'string' ? body.agentId : undefined,
				channelMeta: this.parseChannelMeta(body.channelMeta),
				externalMessageId: typeof body.externalMessageId === 'string' && body.externalMessageId ? body.externalMessageId : undefined,
				sender: typeof body.sender === 'string' ? body.sender : undefined,
				fromChannel: body.fromChannel === true,
				aiPaused: body.aiPaused === true,
			},
		};
	}

	/** Validate the optional ChannelMeta on trusted webhook-ingested messages. */
	private parseChannelMeta(value: unknown): ChannelMeta | undefined {
		if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined;
		const meta = value as Record<string, unknown>;
		if (typeof meta.channel !== 'string' || !meta.channel) return undefined;
		if (typeof meta.externalId !== 'string' || !meta.externalId) return undefined;
		return {
			channel: meta.channel,
			externalId: meta.externalId,
			to: typeof meta.to === 'string' ? meta.to : '',
		};
	}

	/**
	 * Handle the GET request to the /chat/{convId}/messages endpoint in the Durable Object.
	 * @param request - The request object.
	 * @param convId - The conversation ID.
	 * @returns - The response.
	 */
	private async handleListMessages(request: Request, convId: string): Promise<Response> {
		if (!convId) {
			return Response.json({ error: 'conversation_id is required' }, { status: 400 });
		}
		try {
			const url = new URL(request.url);
			const limit = Math.min(Number(url.searchParams.get('limit') ?? 100), 100);
			const startAfterParam = url.searchParams.get('start_after');
			const startAfter = startAfterParam ? new Date(startAfterParam) : null;
			const messages = await getConversationMessagesFromDOStorage(this.ctx.storage, convId, this.env, limit, startAfter);
			return Response.json({ ok: true, messages });
		} catch (error) {
			log.error('list_messages_failed', { error });
			return Response.json({ error: 'Internal server error' }, { status: 500 });
		}
	}

	/**
	 * Handle the POST request to the /chat/{convId}/messages/notify endpoint in the Durable Object.
	 * @param request - The request object.
	 * @param convId - The conversation ID.
	 * @returns - The response.
	 */
	private async handleNotifyMessage(request: Request, convId: string): Promise<Response> {
		let body: { message_id?: string };
		try {
			body = (await request.json()) as typeof body;
		} catch {
			return Response.json({ error: 'Invalid JSON' }, { status: 400 });
		}

		if (!body.message_id || !convId) {
			log.warn('message_id_and_conversation_id_are_required', { body, convId });
			return Response.json({ error: 'message_id and conversation_id are required' }, { status: 400 });
		}
		const delivered = this.notifyNewMessage({
			message_id: body.message_id,
			conversationId: convId,
		});

		return Response.json({ ok: true, delivered });
	}

	/**
	 * Handle the POST request to the /chat/{convId}/messages/notify_agent_assigned endpoint in the Durable Object.
	 * @param request - The request object.
	 * @param convId - The conversation ID.
	 * @returns - The response.
	 */
	private async handleNotifyAgentAssigned(request: Request, convId: string): Promise<Response> {
		let body: { agent_id?: string };
		try {
			body = (await request.json()) as typeof body;
		} catch {
			return Response.json({ error: 'Invalid JSON' }, { status: 400 });
		}

		if (!body.agent_id || !convId) {
			return Response.json({ error: 'agent_id and conversation_id are required' }, { status: 400 });
		}

		await this.notifyAgentAssignedToCustomer(convId, body.agent_id);
		return Response.json({ ok: true });
	}

	private async handleAssignmentEvent(request: Request, convId: string): Promise<Response> {
		// /chat/* is publicly routed, so this trusted-server push must be gated —
		// otherwise a visitor could fake "an agent has joined" system messages.
		if (!isAuthorizedRcApiKey(request, this.env.RC_API_KEY)) {
			return Response.json({ error: 'Unauthorized' }, { status: 401 });
		}

		let event: AssignmentEvent;
		try {
			event = (await request.json()) as AssignmentEvent;
		} catch {
			return Response.json({ error: 'Invalid JSON' }, { status: 400 });
		}

		if (!convId) {
			return Response.json({ error: 'conversation_id is required' }, { status: 400 });
		}

		// Explicit guard, on top of the one inside sendSystemMessage: neither the
		// "agent joined" notice nor the "no agents available" notice is ever posted
		// on a comment or a story (on those it would be a public reply under the
		// customer's post).
		const surface = await this.publicSurfaceKind(convId);
		if (surface !== null) {
			log.info('assignment_event_skipped_on_public_surface', { fn: 'handleAssignmentEvent', status: 'skipped', convId, surface, type: event.type });
			return Response.json({ ok: true, skipped: true });
		}

		switch (event.type) {
			case 'assigned': {
				if (!event.agentId) {
					return Response.json({ error: 'agentId is required' }, { status: 400 });
				}
				await this.notifyAgentAssignedToCustomer(convId, event.agentId);
				await this.sendSystemMessage(convId, 'Good news! An agent is now available and has joined the conversation.');
				break;
			}
			case 'timeout': {
				// Same rules as buildTicketRaisedMessage: quote the reference, and
				// name no reply channel — a widget visitor usually has no email on
				// file, so "we will contact you by email" was unkeepable.
				if (event.ticketsDisabled) {
					// Ticket creation is off for this business: no ticket exists to announce.
					await this.sendSystemMessage(convId, "Unfortunately no agents became available.\n\nYour request is in our team's inbox and they'll get back to you as soon as they can.");
					break;
				}
				const ticketPhrase = event.ticketNumber ? `Support ticket ${event.ticketNumber} has been created` : 'A support ticket has been created';
				await this.sendSystemMessage(convId, `Unfortunately no agents became available.\n\n${ticketPhrase} and our team will get back to you shortly.`);
				break;
			}
			default:
				return Response.json({ error: 'Unknown assignment event type' }, { status: 400 });
		}

		return Response.json({ ok: true });
	}

	/**
	 * Trusted-server push from TeamPresence when the assigned agent's presence
	 * socket connects or fully disconnects. Forwarded to visitor sockets as an
	 * agent_presence frame so the widget updates without waiting for its poll.
	 * RC API key required: the public router forwards any /chat/{id}/* subpath
	 * into this DO, so an unauthenticated event could be spoofed by visitors.
	 */
	private async handleAgentPresenceEvent(request: Request, convId: string): Promise<Response> {
		if (!isAuthorizedRcApiKey(request, this.env.RC_API_KEY)) {
			return Response.json({ error: 'Unauthorized' }, { status: 401 });
		}

		let body: { agent_id?: string; online?: boolean };
		try {
			body = (await request.json()) as typeof body;
		} catch {
			return Response.json({ error: 'Invalid JSON' }, { status: 400 });
		}

		if (!convId || !body.agent_id || typeof body.online !== 'boolean') {
			return Response.json({ error: 'agent_id, online and conversation_id are required' }, { status: 400 });
		}

		log.info('broadcasting_agent_presence_to_visitors', { convId, agentId: body.agent_id, online: body.online });
		this.sendToRole(
			{
				type: 'agent_presence',
				conversationId: convId,
				agent_id: body.agent_id,
				online: body.online,
			},
			MESSAGE_SENDER_TYPE.USER,
		);

		return Response.json({ ok: true });
	}

	/**
	 * Trusted-server push from TeamPresence when a conversation goes back to AI
	 * custody — Release, Resolve, or a hand-back via Takeover. Forwarded to
	 * visitor sockets as an agent_released frame, the counterpart to
	 * agent_assigned.
	 *
	 * The widget has no availability poll behind this: it treats "an agent is
	 * assigned" as a latched state and only re-reads presence for that agent.
	 * Without this push it would keep checking an agent who no longer owns the
	 * conversation for the rest of the visitor's session.
	 *
	 * RC API key required — same reasoning as agent-presence: the public router
	 * forwards any /chat/{id}/* subpath into this DO, so an unauthenticated
	 * event could be spoofed by visitors.
	 */
	private async handleAgentReleasedEvent(request: Request, convId: string): Promise<Response> {
		if (!isAuthorizedRcApiKey(request, this.env.RC_API_KEY)) {
			return Response.json({ error: 'Unauthorized' }, { status: 401 });
		}

		let body: { agent_id?: string | null };
		try {
			body = (await request.json()) as typeof body;
		} catch {
			return Response.json({ error: 'Invalid JSON' }, { status: 400 });
		}

		if (!convId) {
			return Response.json({ error: 'conversation_id is required' }, { status: 400 });
		}

		log.info('broadcasting_release_to_visitors', { convId, agentId: body.agent_id ?? null });
		this.sendToRole(
			{
				type: 'agent_released',
				conversationId: convId,
				agent_id: body.agent_id ?? null,
			},
			MESSAGE_SENDER_TYPE.USER,
		);

		return Response.json({ ok: true });
	}

	/**
	 * Notify all connected WebSocket clients that a new message has been sent.
	 * @param payload - The payload to send to the clients.
	 * @param exclude - The WebSocket client to exclude from the notification.
	 * @returns True if the message was delivered to at least one client, false otherwise.
	 */
	private notifyNewMessage(payload: Omit<MessageNotifyPayload, 'type'>, exclude?: WebSocket): boolean {
		log.info('notifying_new_message', { payload });
		log.info('broadcast_exclusions_resolved', { exclude });
		const data = JSON.stringify({ type: 'message', ...payload });
		let delivered = false;
		for (const ws of this.ctx.getWebSockets()) {
			if (ws !== exclude && ws.readyState === WebSocket.READY_STATE_OPEN) {
				ws.send(data);
				delivered = true;
			}
		}
		return delivered;
	}

	/**
	 * Notify visitor WebSocket clients that a human agent now owns the conversation.
	 * @param convId - The conversation ID.
	 * @param agentId - The agent ID.
	 */
	private async notifyAgentAssignedToCustomer(convId: string, agentId: string): Promise<void> {
		const agentName = await getAgentDisplayName(this.supabase, agentId);
		log.info('notifying_customer_of_agent_assignment', { convId, agentId, agentName });
		this.sendToRole(
			{
				type: 'agent_assigned',
				conversationId: convId,
				agent_id: agentId,
				agent_name: agentName,
			},
			MESSAGE_SENDER_TYPE.USER,
		);
	}

	/**
	 * Tell the visitor's widget that this conversation is finished, so it can
	 * reset itself instead of sitting on a transcript nobody will answer.
	 *
	 * Visitor sockets only: an agent's dashboard tracks conversation status
	 * through the inbox, and has no frame to reload.
	 *
	 * Sent only for the idle-timeout close. The other two ways a conversation
	 * resolves both leave the customer mid-interaction — the dashboard's Resolve
	 * button usually sends a CSAT request in the same breath, and the rating
	 * capture answers with a thank-you — and resetting the widget under either
	 * would wipe the message they were meant to see.
	 * @param convId - The conversation ID.
	 */
	private notifyConversationResolved(convId: string, reason: ConversationResolvedPayload['reason']): void {
		const payload: ConversationResolvedPayload = {
			type: 'conversation_resolved',
			conversationId: convId,
			reason,
		};
		log.info('notifying_visitor_that_conversation_closed', { payload });
		this.sendToRole(payload, MESSAGE_SENDER_TYPE.USER);
	}

	/**
	 * Extract the conversation ID from the pathname.
	 * @param pathname - The pathname.
	 * @returns - The conversation ID.
	 */
	private extractConversationId(pathname: string): string {
		const match = pathname.match(/^\/chat\/([a-zA-Z0-9_-]+)/);
		return match?.[1] ?? '';
	}

	/**
	 * Extract the message ID from the pathname.
	 * @param pathname - The pathname.
	 * @returns - The message ID.
	 */
	private extractMessageId(pathname: string): string | null {
		const match = pathname.match(/^\/chat\/[a-zA-Z0-9_-]+\/messages\/([a-zA-Z0-9_-]+)$/);
		return match?.[1] ?? null;
	}

	/**
	 * Check if the request is a POST request to the /chat/{convId}/messages endpoint.
	 * @param pathname - The pathname.
	 * @param method - The method.
	 * @returns - True if the request is a POST request to the /chat/{convId}/messages endpoint, false otherwise.
	 */
	private isMessagesPost(pathname: string, method: string): boolean {
		return method === 'POST' && /^\/chat\/[a-zA-Z0-9_-]+\/messages$/.test(pathname);
	}

	/**
	 * Check if the request is a GET request to the /chat/{convId}/messages endpoint for an agent.
	 * @param pathname - The pathname.
	 * @param method - The method.
	 * @param role - The role.
	 * @returns - True if the request is a GET request to the /chat/{convId}/messages endpoint for an agent, false otherwise.
	 */
	private isAgentMessageGet({ pathname, method, role }: { pathname: string; method: string; role: ConnectionRole }): boolean {
		const isMatch = method === 'GET' && role === MESSAGE_SENDER_TYPE.AGENT && /^\/chat\/[^\/]+\/messages\/?$/.test(pathname);
		log.info('is_agent_message_get', { pathname, method, role, isMatch });
		return isMatch;
	}

	/**
	 * Conversation-level sliding window rate limiter for visitor messages.
	 * Prunes expired timestamps, rejects when the window is full, otherwise records the attempt.
	 * @returns - The rate limit result.
	 */
	private checkMessageRateLimit(): RateLimitResult {
		log.info('checking_message_rate_limit');
		const now = Date.now();
		const cutoff = now - MESSAGE_RATE_LIMIT_WINDOW_MS;

		this.messageTimestamps = this.messageTimestamps.filter((ts) => ts >= cutoff);
		if (this.messageTimestamps.length >= MESSAGE_RATE_LIMIT_MAX) {
			log.warn('message_rate_limit_exceeded');
			return { allowed: false, retryAfter: MESSAGE_RATE_LIMIT_RETRY_AFTER_SECONDS };
		}

		this.messageTimestamps.push(now);
		log.info('message_rate_limit_allowed');
		return { allowed: true };
	}

	/**
	 * Limits concurrent visitor WebSocket connections per conversation. Agents are always allowed.
	 * @param role - The role.
	 * @returns - The connection limit result.
	 */
	private checkConnectionLimit(role: ConnectionRole): ConnectionLimitResult {
		log.info('checking_connection_limit', { role });
		if (role !== MESSAGE_SENDER_TYPE.USER) {
			return { allowed: true };
		}

		let visitorConnections = 0;
		for (const ws of this.ctx.getWebSockets()) {
			const session = ws.deserializeAttachment() as SessionAttachment | null;
			log.info('session_deserialized', { session });
			if (session?.role === MESSAGE_SENDER_TYPE.USER) {
				visitorConnections++;
			}
		}

		if (visitorConnections >= MAX_VISITOR_CONNECTIONS) {
			log.warn('connection_limit_exceeded', { visitorConnections });
			return { allowed: false };
		}
		log.info('connection_limit_allowed', { visitorConnections });
		return { allowed: true };
	}

	/**
	 * Broadcast to all sockets except sender.
	 * @param payload - The payload to broadcast.
	 * @param exclude - The WebSocket to exclude from the broadcast.
	 */
	private broadcast(payload: object, exclude?: WebSocket) {
		const data = JSON.stringify(payload);
		for (const ws of this.ctx.getWebSockets()) {
			if (ws !== exclude && ws.readyState === WebSocket.READY_STATE_OPEN) {
				ws.send(data);
			}
		}
	}

	/**
	 * Send to a specific role only (e.g. only agents).
	 * @param payload - The payload to send.
	 * @param role - The role.
	 */
	private sendToRole(payload: object, role: ConnectionRole) {
		const data = JSON.stringify(payload);
		for (const ws of this.ctx.getWebSockets()) {
			const session = ws.deserializeAttachment() as SessionAttachment | null;
			if (session?.role === role && ws.readyState === WebSocket.READY_STATE_OPEN) {
				ws.send(data);
			}
		}
	}

	/**
	 * Decide whether the AI or a human agent should respond to a user message.
	 *
	 * Routing decisions (in order):
	 *   1. assigned_agent_id IS SET → human owns the conversation; skip escalation detection
	 *      and skip AI so two owners never reply to the same visitor message.
	 *   2. assigned_agent_id IS NULL → run escalation detection before any AI response.
	 *      If escalation is required, persist metadata and trigger assignment instead of AI.
	 *   3. No escalation → continue the normal AI response flow (triggerBotResponse).
	 *
	 * Escalation detection exists because customers signal human-handoff intent in varied,
	 * indirect language that keyword rules miss. It runs only while assigned_agent_id is
	 * null — once a human is assigned, the conversation stays in the human workflow.
	 * @param convId - The conversation ID.
	 * @param visitorId - The visitor ID.
	 * @param isTyping - Whether the user is typing.
	 * @returns - The result of the typing to the assigned agent.
	 */
	private async forwardUserTypingToAssignedAgent(convId: string, visitorId: string, isTyping: boolean) {
		const assignment = await getConversationAssignmentState(this.supabase, convId);
		if (assignment.status !== 'assigned') {
			log.warn('skipping_typing_assigned_agent_conversation_not_assigned', { convId });
			return;
		}

		const result = await sendTypingToAgent(this.env, {
			conversationId: convId,
			teamId: assignment.teamId,
			candidateAgentIds: [assignment.agentId],
			isTyping,
			sender: MESSAGE_SENDER_TYPE.USER,
			visitorId,
		});
		if (!result.ok) {
			log.warn('send_typing_to_assigned_agent_failed', { result });
		}
	}

	/**
	 * Notify every connected dashboard agent of the team about a new message
	 * (used for unassigned/AI conversations, which have no assigned agent to target).
	 * Fire-and-forget: delivery failures only affect live updates, never the message itself.
	 * @param convId - The conversation ID.
	 * @param messageId - The bare message ID (not the storage key).
	 * @param sender - The message sender type.
	 * @param teamId - The team ID; read from DO storage when omitted.
	 */
	private broadcastMessageToTeamAgents(convId: string, messageId: string, sender: MessageSenderType, teamId?: string): void {
		this.ctx.waitUntil(
			(async () => {
				const resolvedTeamId = teamId ?? (await this.ctx.storage.get<string>(DO_STORAGE_KEYS.teamId));
				if (!resolvedTeamId) {
					log.warn('no_team_id_available', { fn: 'broadcastMessageToTeamAgents', convId });
					return;
				}
				const result = await sendMessageToAgent(this.env, {
					conversationId: convId,
					teamId: resolvedTeamId,
					sender,
					messageId,
					surface: await this.publicSurfaceKind(convId),
				});
				if (!result.ok) {
					log.warn('broadcast_message_to_team_agents_failed', { fn: 'broadcastMessageToTeamAgents', convId, result });
				}
			})(),
		);
	}

	/**
	 * Push an outbound reply (agent / bot / system) to the conversation's
	 * external channel (WhatsApp, Instagram, Facebook, ...) via the provider's
	 * send API with Vault-hydrated credentials. No-op for web/widget
	 * conversations. Fire-and-forget: runs in waitUntil and never blocks the
	 * message save or the WebSocket frames.
	 *
	 * THE choke point for everything the platform says to a customer — the only
	 * caller of a provider's sendReply — so the public-surface rule lives here:
	 * on a comment or a story every outbound message is a PUBLIC reply under the
	 * customer's post, so an 'automated' message (agent-joined notice, greeting,
	 * AI answer, rating request, nudge …) is refused no matter which code path
	 * produced it. Only a person's own reply ('agent') goes out.
	 * @param convId - The conversation ID.
	 * @param content - The message content to deliver.
	 * @param origin - 'agent' for a human's own reply, 'automated' for anything the system wrote.
	 */
	private deliverToChannel(convId: string, content: string, origin: 'agent' | 'automated'): void {
		this.ctx.waitUntil(this.sendToChannel(convId, content, origin).then(() => undefined));
	}

	/**
	 * Deliver an agent's reply and, for a comment, close the conversation once the
	 * platform has accepted it. Closing is silent (no message to the customer) and
	 * conditional on delivery: a reply that failed to post leaves the comment open
	 * for another try. It also stands down when a newer comment arrived after the
	 * reply was accepted, so a customer who answered back is never buried.
	 */
	private deliverAgentReplyToChannel(convId: string, content: string, reply: { teamId: string; agentId: string | null }): void {
		const acceptedAt = Date.now();
		this.ctx.waitUntil(
			(async () => {
				const delivered = await this.sendToChannel(convId, content, 'agent');
				if (!delivered || (await this.publicSurfaceKind(convId)) !== 'comment') return;

				const lastInboundAt = (await this.ctx.storage.get<number>(DO_STORAGE_KEYS.lastCommentInboundAt)) ?? 0;
				if (lastInboundAt > acceptedAt) {
					log.info('comment_auto_resolve_skipped_newer_comment', { fn: 'deliverAgentReplyToChannel', status: 'skipped', convId });
					return;
				}

				const resolved = await resolveCommentAfterAgentReply(this.supabase, convId, reply.agentId);
				if (resolved && reply.teamId) {
					log.info('comment_auto_resolved_after_reply', { fn: 'deliverAgentReplyToChannel', status: 'success', convId, agentId: reply.agentId });
					await broadcastConversationResolvedToTeam(this.env, { teamId: reply.teamId, conversationId: convId, source: 'agent_reply' });
				}
			})(),
		);
	}

	/** Send one outbound message through the conversation's provider. Resolves true only when the platform accepted it. */
	private async sendToChannel(convId: string, content: string, origin: 'agent' | 'automated'): Promise<boolean> {
		try {
			const meta = await this.resolveChannelMeta(convId);
			if (!meta) return false;

			if (origin === 'automated' && !isAutomatedMessageAllowed(publicSurfaceOf(meta.to))) {
				log.warn('automated_message_blocked_on_public_surface', { fn: 'sendToChannel', status: 'skipped', convId, channel: meta.channel });
				return false;
			}

			const provider = CHANNEL_PROVIDERS[meta.channel];
			if (!provider) {
				log.warn('no_provider_adapter_for_channel', { fn: 'deliverToChannel', channel: meta.channel });
				return false;
			}

			const connection = meta.externalId
				? await getChannelConnection(this.env, meta.channel, meta.externalId)
				: await getActiveChannelConnection(this.env, (await this.getStoredTeamId()) ?? '', meta.channel);
			if (!connection) {
				log.warn('no_active_connection_for_channel', {
					fn: 'deliverToChannel',
					channel: meta.channel,
					externalId: meta.externalId,
				});
				return false;
			}
			if (!meta.to) {
				log.warn('no_outbound_address_for_conversation', { fn: 'deliverToChannel', convId });
				return false;
			}

			// The AI writes Markdown for the web widget, which renders it. No
			// other channel does (WhatsApp, Instagram, SMS … would show the
			// asterisks), so they get plain text. Telegram is the exception: it
			// converts the Markdown to its own formatting inside sendReply.
			const outbound = meta.channel === 'telegram' ? content : markdownToPlainText(content);
			log.info('sending_reply_to_channel', { fn: 'deliverToChannel', convId, channel: meta.channel, to: meta.to, origin });
			await provider.sendReply(connection, meta.to, outbound);
			return true;
		} catch (error) {
			log.error('deliver_reply_to_channel_failed', { fn: 'deliverToChannel', convId, error });
			return false;
		}
	}

	/**
	 * The conversation's outbound channel address: DO storage first (written on
	 * webhook ingest), falling back to the conversation row for conversations
	 * whose meta predates this DO instance. Returns null for web conversations.
	 * @param convId - The conversation ID.
	 */
	private async resolveChannelMeta(convId: string): Promise<ChannelMeta | null> {
		if (this.cachedChannelMeta !== undefined) {
			return this.cachedChannelMeta;
		}

		const stored = await this.ctx.storage.get<ChannelMeta>(DO_STORAGE_KEYS.channelMeta);
		if (stored) {
			this.cachedChannelMeta = CHANNEL_PROVIDERS[stored.channel] ? stored : null;
			return this.cachedChannelMeta;
		}

		const { data, error } = await this.supabase
			.from('conversations')
			.select('channel, visitor_id, metadata, thread_ref')
			.eq('id', convId)
			.maybeSingle();
		if (error) {
			// Transient lookup failure — don't cache, retry on the next message.
			return null;
		}
		if (!data?.channel || !CHANNEL_PROVIDERS[data.channel]) {
			this.cachedChannelMeta = null;
			return null;
		}
		const metadata = (data.metadata ?? {}) as Record<string, unknown>;
		const threadRef = (typeof data.thread_ref === 'string' ? data.thread_ref : null) ?? (typeof metadata.threadRef === 'string' ? metadata.threadRef : null);
		const meta: ChannelMeta = {
			channel: data.channel,
			externalId: '', // unknown here — sender falls back to the team's active connection
			to: threadRef ?? data.visitor_id ?? '',
		};
		await this.ctx.storage.put(DO_STORAGE_KEYS.channelMeta, meta);
		this.cachedChannelMeta = meta;
		return meta;
	}

	/**
	 * True for a comment or story conversation (see utils/channel-surface.ts),
	 * judged by its reply address. A failed lookup reads as an ordinary chat.
	 * @param convId - The conversation ID.
	 */
	private async isPublicSurfaceConversation(convId: string): Promise<boolean> {
		return (await this.publicSurfaceKind(convId)) !== null;
	}

	/** 'comment' | 'story' for a public-surface conversation, null for a chat. */
	private async publicSurfaceKind(convId: string): Promise<'comment' | 'story' | null> {
		const meta = await this.resolveChannelMeta(convId).catch(() => null);
		return publicSurfaceOf(meta?.to);
	}

	/**
	 * Route a user message to the assigned agent or escalate to human.
	 * @param convId - The conversation ID.
	 * @param userMessage - The user message.
	 * @param messageId - The message ID.
	 */
	private async routeUserMessageToAssignedAgent({
		convId,
		userMessage,
		messageId,
		teamId,
	}: {
		convId: string;
		userMessage: string;
		messageId: string;
		teamId: string;
	}): Promise<boolean> {
		// CSAT capture first: when a rating request is pending and this message
		// contains a 1–5 rating, store it and thank the customer — it must not
		// reopen the conversation, reach an agent, or invoke the AI.
		//
		// Unless a booking is in progress: "2" under a numbered list of times is
		// a pick, not a two-star rating. The list or hold was offered AFTER any
		// rating request that is still pending, so it is the more recent
		// question and the one the customer is answering.
		if (!(await this.hasLiveBookingFlow()) && (await this.handleCsatReplyIfPending(convId, userMessage))) {
			return true;
		}
		// A parked (snoozed) conversation wakes up on a customer message so the
		// reply is not left invisible. A RESOLVED one never does: it is terminal,
		// and a message for it was already rerouted to a new conversation by the
		// gate in fetch() before anything reached this point.
		this.ctx.waitUntil(reopenSnoozedConversation(this.supabase, convId));

		// A COMMENT belongs to the whole inbox: nobody claims it, so there is no
		// assignee to route to and no AI to run. Every agent of the team is told, and
		// the message waits there until one of them replies (which closes it).
		const surface = await this.publicSurfaceKind(convId);
		if (surface === 'comment') {
			this.broadcastMessageToTeamAgents(convId, messageId, MESSAGE_SENDER_TYPE.USER, teamId);
			return true;
		}

		const assignment = await getConversationAssignmentState(this.supabase, convId);
		log.info('assignment_state', { fn: 'routeUserMessageToAssignedAgent', assignment });
		if (assignment.status === 'assigned') {
			// Human ownership disables both escalation detection and AI responses.
			// The assigned agent replies via their websocket connection.
			log.info('skipping_escalation_ai_conversation_owned_agent', {
				fn: 'routeUserMessageToAssignedAgent',
				agentId: assignment.agentId,
			});
			const result = await sendMessageToAgent(this.env, {
				conversationId: convId,
				teamId: assignment.teamId,
				candidateAgentIds: [assignment.agentId],
				sender: MESSAGE_SENDER_TYPE.USER,
				messageId: messageId,
			});
			if (!result.ok) {
				log.error('send_message_to_agent_failed', { fn: 'routeUserMessageToAssignedAgent', result });
				return false;
			}
			return true;
		}
		if (assignment.status === 'error') {
			log.error('assignment_lookup_failed_proceeding_escalation_ai_conversation', { fn: 'routeUserMessageToAssignedAgent', convId });
		}
		log.info('agent_is_not_assigned_nor_error', { fn: 'routeUserMessageToAssignedAgent', convId, assignment });
		// Unassigned conversations have no target agent — surface the message on every agent's dashboard.
		this.broadcastMessageToTeamAgents(convId, messageId, MESSAGE_SENDER_TYPE.USER, teamId);
		// Per-conversation AI takeover toggle (dashboard "AI enabled" switch):
		// when off, the message is left for a human and no bot reply is produced.
		if (!isAiAllowed(surface) || !(await this.shouldAiAnswerConversation(convId))) {
			log.info('ai_disabled_for_conversation_leaving_for_human', { fn: 'routeUserMessageToAssignedAgent', convId, surface });
			return true;
		}
		// Team-level Deployment toggle ("AI responding" per channel,
		// agent_runtime_config.deploymentChannels[channel]): when the owner turns
		// it off for the channel this conversation arrived on, the worker must not
		// produce AI replies — the message stays visible on agent dashboards for a
		// human, like a regular chat. Checked BEFORE the credit increment so
		// disabled channels don't consume AI credits.
		const teamConfigForGate = await getTeamConfigFromMetadataDO(this.env, teamId);
		const channelMetaForGate = await this.resolveChannelMeta(convId);
		const aiChannelKey = channelMetaForGate?.channel ?? 'website';
		const channelAiEnabled = isAiChannelEnabled(teamConfigForGate, aiChannelKey);
		if (!channelAiEnabled) {
			log.info('ai_channel_disabled_leaving_for_human', {
				fn: 'routeUserMessageToAssignedAgent',
				convId,
				teamId,
				channel: aiChannelKey,
			});
			return true;
		}
		// Voice Only agent (AI Agent step → Agent Type): the AI answers by call,
		// never in text. The widget already hides the composer, but a stale
		// embed or a direct API post must not get a typed answer either — the
		// message is left for a human. Ordered so the plan lookup only runs for
		// the rare VOICE team, and matched to the widget config's own rule so
		// the two layers can never disagree.
		if (isVoiceOnlyAgent(teamConfigForGate) && (await isVoiceIncludedInPlan(this.supabase, teamConfigForGate?.org_plan_id))) {
			log.info('voice_only_agent_no_text_reply_leaving_human', {
				fn: 'routeUserMessageToAssignedAgent',
				convId,
				teamId,
			});
			return true;
		}
		try {
			const incremented = await this.incrementAiMessageCount(teamId);
			// Rate limit has reached, so we will not proceed with the AI response and will return false
			if (!incremented) {
				log.error('increment_ai_message_count_failed', { fn: 'routeUserMessageToAssignedAgent', teamId });
				return true;
			}
		} catch (error) {
			log.error('increment_ai_message_count_failed', { fn: 'routeUserMessageToAssignedAgent', teamId, error });
			return true;
		}
		// Single preprocessing call handles escalation, direct replies, and RAG enrichment.
		log.info('handle_unassigned_customer_message', { fn: 'routeUserMessageToAssignedAgent', convId, userMessage });
		return await this.handleUnassignedCustomerMessage(convId, userMessage, teamId, teamConfigForGate);
	}

	/** Escalation trigger words for the team, cached for a short window. */
	private async getCachedTriggersAlerts(teamId: string): Promise<TriggersAlertsConfig> {
		const TRIGGER_WORDS_CACHE_TTL_MS = 5 * 60 * 1000;
		if (this.cachedTriggersAlerts && Date.now() - this.cachedTriggersAlerts.fetchedAt < TRIGGER_WORDS_CACHE_TTL_MS) {
			return this.cachedTriggersAlerts.config;
		}
		const config = await getTriggersAlertsConfig(this.supabase, teamId);
		this.cachedTriggersAlerts = { config, fetchedAt: Date.now() };
		return config;
	}

	/**
	 * CSAT capture: when the conversation is awaiting a rating (csat_requested_at
	 * set by the dashboard's Resolve flow or the idle path, csat_rating still
	 * NULL, and still inside CSAT_REPLY_WINDOW_MS) and the customer's message
	 * parses as a 1–5 rating, persist it, close the conversation, and thank the
	 * customer. Returns true when the message was consumed as a rating (skip
	 * routing/AI); false lets the normal flow continue.
	 *
	 * Both halves of the guard matter, and both are bounded: an EXPIRED request
	 * is not pending (isCsatPending), and a message that merely contains a digit
	 * is not a rating (parseCsatRating). Between them, CSAT can never swallow a
	 * legitimate customer message.
	 * @param convId - The conversation ID.
	 * @param userMessage - The customer's message.
	 */
	private async handleCsatReplyIfPending(convId: string, userMessage: string): Promise<boolean> {
		try {
			const { data, error } = await this.supabase
				.from('conversations')
				.select('status, csat_requested_at, csat_rating')
				.eq('id', convId)
				.maybeSingle();
			if (error || !data || !isCsatPending(data)) {
				return false;
			}
			// The dashboard's Resolve is what usually sends the CSAT request, so
			// the conversation is normally resolved ALREADY by the time a rating
			// arrives. Only a rating that closes a still-open chat is a status
			// change worth marking in the thread.
			const wasOpen = data.status !== 'resolved';

			const rating = parseCsatRating(userMessage);
			if (rating === null) {
				return false;
			}

			const ratedAt = new Date().toISOString();
			const { error: updateError } = await this.supabase
				.from('conversations')
				.update({
					csat_rating: rating,
					csat_rated_at: ratedAt,
					// A rating reply closes the loop — never reopens the conversation.
					status: 'resolved',
					updated_at: ratedAt,
				})
				.eq('id', convId)
				// Only ever the FIRST rating: two replies racing in cannot overwrite
				// a captured score, and a re-delivered message cannot re-close a
				// conversation that has already been rated.
				.is('csat_rating', null);
			if (updateError) {
				log.error('store_csat_rating_failed', { fn: 'handleCsatReplyIfPending', convId, error: updateError });
				return false;
			}

			log.info('csat_rating_captured', { fn: 'handleCsatReplyIfPending', convId, rating });
			if (wasOpen) {
				await recordConversationStatusEvent(this.supabase, convId, 'resolved', 'csat_rating');
			}
			await this.sendBotReply(convId, CSAT_THANK_YOU_MESSAGE);
			return true;
		} catch (error) {
			log.error('csat_check_failed', { fn: 'handleCsatReplyIfPending', convId, error });
			return false;
		}
	}

	/**
	 * True when a human — not the bot — owns the next reply: the conversation is
	 * waiting for someone to claim it ('queued'), or is already assigned. A wait
	 * that expired into a ticket ('timeout') is NOT one of these — nobody is
	 * coming to it any more, so the AI answers again; see utils/handover-state,
	 * which decides custody so this gate and the handover writer cannot drift.
	 * Fails CLOSED to false on a read error so a transient fault leaves the AI
	 * answering rather than leaving the customer with silence.
	 * @param convId - The conversation ID.
	 */
	private async isAwaitingHumanClaim(convId: string): Promise<boolean> {
		try {
			const { data, error } = await this.supabase
				.from('conversations')
				.select('assigned_agent_id, assignment_status')
				.eq('id', convId)
				.maybeSingle();
			if (error || !data) {
				return false;
			}
			return isHumanCustody(data);
		} catch (error) {
			log.error('lookup_failed', { fn: 'isAwaitingHumanClaim', convId, error });
			return false;
		}
	}

	/**
	 * May the AI answer in this conversation?
	 *
	 * Two conditions, one read. The per-conversation toggle
	 * (conversations.ai_enabled, NOT NULL default true): only an explicit false
	 * disables the bot. And custody: a RESOLVED conversation never gets another
	 * bot reply — the ingest gate normally reroutes a customer message long
	 * before this, but a conversation resolved in the moment between that gate
	 * and this point would otherwise still be answered into, which is exactly
	 * the "closed chat kept talking" symptom.
	 *
	 * A missing row or a read error fails open so a transient fault never
	 * silences the AI.
	 * @param convId - The conversation ID.
	 */
	private async shouldAiAnswerConversation(convId: string): Promise<boolean> {
		// A story is answered by a person only, whatever the conversation's AI
		// toggle says. A comment follows the business's per-channel "AI replies to
		// comments" setting, checked in routeUserMessageToAssignedAgent; its own
		// ai_enabled (below) still lets an agent who claimed it keep the AI out.
		if ((await this.publicSurfaceKind(convId)) === 'story') {
			log.info('story_no_ai_reply', { fn: 'shouldAiAnswerConversation', convId });
			return false;
		}
		try {
			const { data, error } = await this.supabase.from('conversations').select('ai_enabled, status').eq('id', convId).maybeSingle();
			if (error || !data) {
				return true;
			}
			if (isTerminalConversationStatus(data.status)) {
				log.info('conversation_closed_no_ai_reply', { fn: 'shouldAiAnswerConversation', convId, status: data.status });
				return false;
			}
			return data.ai_enabled !== false;
		} catch (error) {
			log.error('lookup_failed', { fn: 'shouldAiAnswerConversation', convId, error });
			return true;
		}
	}

	/**
	 * Unified bot pipeline: one LLM call for summary update, intent classification, enrichment, and escalation.
	 * @param convId - The conversation ID.
	 * @param userMessage - The user message.
	 * @param teamId - The team ID.
	 * @returns - The result of the unassigned customer message.
	 */
	private async handleUnassignedCustomerMessage(
		convId: string,
		userMessage: string,
		teamId: string,
		prefetchedTeamConfig?: GroupedTeamWithPlanLimit | null,
	): Promise<boolean> {
		log.info('handling_unassigned_customer_message', { fn: 'handleUnassignedCustomerMessage', convId, userMessage, teamId });
		// Data collection: persist any volunteered contact details (email / phone /
		// explicit "my name is …") onto the conversation's contact record.
		// Fire-and-forget — never blocks or fails the reply flow.
		this.ctx.waitUntil(captureContactDetailsFromMessage(this.supabase, { conversationId: convId, teamId, message: userMessage }));

		// Waiting for a human: the customer asked for an agent and the queue entry
		// is live, so the AI is no longer this conversation's custodian and must
		// stay quiet — a bot answering over a queued handoff is exactly what the
		// customer just declined. The message is still stored and pushed to the
		// team's agents; it simply gets no bot reply. A wait that already expired
		// into a ticket is NOT this case (utils/handover-state): nobody is coming,
		// so the AI answers rather than leaving the customer talking to a wall.
		if (await this.isAwaitingHumanClaim(convId)) {
			log.info('conversation_awaiting_human_claim_bot_stays_silent', { fn: 'handleUnassignedCustomerMessage', convId });
			return true;
		}

		const memory = await this.getConversationMemory(convId);
		log.info('conversation_memory', { fn: 'handleUnassignedCustomerMessage', memory });
		/**
		 * If the pending escalation message is handled, we bump the conversation message count and return true
		 * Why we bump the conversation message count?
		 * Because the pending escalation message is handled,
		 * we need to update the conversation memory with the new message count.
		 */
		const pendingEscalation = await this.handlePendingEscalationMessage(convId, memory.summary);
		if (pendingEscalation) {
			/**
			 * If the pending escalation message is handled,
			 * we bump the conversation message count and return true
			 * Why we bump the conversation message count?
			 * Because the pending escalation message is handled,
			 * we need to update the conversation memory with the new message count.
			 */
			log.info('pending_escalation_message_handled', { fn: 'handleUnassignedCustomerMessage', convId });
			await this.bumpConversationMessageCount(memory);
			log.info('conversation_message_count_bumped', { fn: 'handleUnassignedCustomerMessage', convId });
			return true;
		}

		/**
		 * Deterministic escalation: trigger words configured in the dashboard
		 * (Customer Service → Triggers & alerts) are a guarantee — a matching
		 * message goes straight to the human-handoff flow, before (and instead
		 * of) any LLM preprocessing.
		 */
		const triggersAlerts = await this.getCachedTriggersAlerts(teamId);
		const matchedWords = matchTriggerWords(userMessage, triggersAlerts.triggerWords);
		if (matchedWords.length > 0) {
			log.info('trigger_word_escalation', { fn: 'handleUnassignedCustomerMessage', convId, matchedWords });
			await this.bumpConversationMessageCount(memory);
			const escalationMetadata: EscalationAssignmentMetadata = {
				updated_summary: memory.summary.trim() || userMessage,
				reason: `Matched escalation trigger word(s): ${matchedWords.join(', ')}`,
				confidence: 1,
				trigger_words: matchedWords,
			};
			await this.executeEscalationHandoff(convId, teamId, escalationMetadata);
			return true;
		}

		// Appointment booking, before the intent engine: a customer in the middle
		// of picking a time, or asking for one, is answered from the dashboard's
		// real availability rather than from the knowledge base. Deterministic
		// (no model), so it costs nothing on the turns it does not claim — and it
		// claims none at all for a business with booking switched off.
		this.bookingClaimedTurn = false;
		if (await this.handleBookingTurn(convId, userMessage, teamId, prefetchedTeamConfig ?? null)) {
			this.bookingClaimedTurn = true;
			await this.bumpConversationMessageCount(memory);
			return true;
		}

		// An External API request in progress (details being collected, or a
		// confirmation awaited) goes straight to the answer engine — see
		// continuesExternalApiRequest. Trigger words were checked above.
		if (await this.continuesExternalApiRequest(userMessage, teamId)) {
			log.info('external_api_request_continued', { fn: 'handleUnassignedCustomerMessage', convId, teamId });
			await this.bumpConversationMessageCount(memory);
			return await this.triggerBotResponse({ convId, userMessage, teamId, prefetchedTeamConfig });
		}

		/**
		 * If the deep seek API key is not found, we bump the conversation message count and return false
		 * Why we bump the conversation message count?
		 * Because the deep seek API key is not found, we need to update the conversation memory with the new message count.
		 */
		const deepSeekApiKey = this.env.DEEPSEEK_API_KEY;
		// Any configured intent engine will do — DeepSeek primary, OpenAI fallback.
		// Gating on the DeepSeek key alone used to skip preprocessing entirely when
		// it was missing, which also skipped the "talk to a human" keyword shortcut
		// that lives inside preprocessConversationTurn, so an explicit request for
		// an agent was answered by the bot instead of being escalated.
		if (!hasIntentEngine(this.env, deepSeekApiKey)) {
			log.warn('no_intent_engine_configured_falling_back_rag', { fn: 'handleUnassignedCustomerMessage', convId });
			await this.bumpConversationMessageCount(memory);
			log.info('conversation_message_count_bumped', { fn: 'handleUnassignedCustomerMessage', convId });
			/**
			 * If the deep seek API key is not found, we trigger the bot response and return true
			 * Why we trigger the bot response?
			 * Because the DEEPSEEK_API_KEY is not found, we need to trigger the bot response.
			 */
			return await this.triggerBotResponse({ convId, userMessage, teamId });
		}
		log.info('sending_typing_to_user', { fn: 'handleUnassignedCustomerMessage', convId });
		this.sendToRole(
			{
				type: 'typing',
				conversationId: convId,
				is_typing: true,
				sender_type: MESSAGE_SENDER_TYPE.BOT,
			},
			MESSAGE_SENDER_TYPE.USER,
		);
		const [teamConfig, allowedContentTypes] = await Promise.all([
			// Reuse the config already fetched by the channel gate in
			// routeUserMessageToAssignedAgent — avoids a second metadata-DO
			// roundtrip (and DB query) per message.
			prefetchedTeamConfig !== undefined ? Promise.resolve(prefetchedTeamConfig) : getTeamConfigFromMetadataDO(this.env, teamId),
			getAllowedContentTypesFromMetadataDO(this.env, teamId),
		]);

		let turn: ConversationTurnResult | null = null;

		// Abort — not just ignore — the intent engine once its total budget is
		// spent. The signal is threaded into each provider's fetch, so on timeout
		// the underlying request is actually cancelled (a bare Promise.race would
		// leave it running and billing tokens for a response no one reads). The
		// abort rejects the fetch, which surfaces as the same null fallback.
		//
		// This is the budget for ALL providers, not one: the engine gives DeepSeek
		// 7s and OpenAI 6s (escalation-detector.constants.ts), so a value below
		// their sum would abort the fallback before it could answer and quietly
		// undo the failover. Only a DeepSeek failure reaches the longer wait; a
		// healthy turn still answers inside 7s.
		// The lines the customer's message may be answering — including the worker's
		// own notices, which are stored as SYSTEM messages. Read before the timer
		// starts so the intent budget covers only the model call.
		const recentMessages = buildIntentContext(await this.getMergedRecentMessages(convId), userMessage);
		const intentAbort = new AbortController();
		const intentTimeout = setTimeout(() => intentAbort.abort(new Error('Intent Engine Timeout')), INTENT_ENGINE_TOTAL_BUDGET_MS);
		try {
			turn = await preprocessConversationTurn(
				this.env,
				deepSeekApiKey,
				{
					currentMessage: userMessage,
					conversationSummary: memory.summary,
					recentMessages,
					botName: teamConfig?.name,
					businessDescription: teamConfig?.description,
					// business_industry is jsonb {key, displayName, customLabel?} — the intent
					// engine expects a plain string (customLabel for the "Others" option).
					businessIndustry: resolveBusinessIndustryLabel(teamConfig?.business_industry),
					allowedContentTypes,
					questionEnrichPromptOverride: teamConfig?.question_enrich_prompt,
					// The literal matcher above already ran and missed, so the same words
					// go to the model as TOPICS — that is what catches "I will complain"
					// when the configured word is "complaint".
					escalationTopics: triggersAlerts.triggerWords,
					behaviourDetectionEnabled: triggersAlerts.frustrationEscalation,
					// Only a business that takes appointments gets the booking
					// section — everyone else's prompt is unchanged.
					bookingEnabled: teamConfig?.is_booking_enabled === true,
				},
				intentAbort.signal,
			);
		} catch (error) {
			log.error('conversation_preprocessing_failed_or_timed_out_falling_back_standard', { error });
			turn = null;
		} finally {
			clearTimeout(intentTimeout);
		}
		log.info('conversation_turn', { fn: 'handleUnassignedCustomerMessage', turn });
		if (turn && turn.updated_summary) {
			const memoryUpdated: ConversationMemory = {
				...withFirstIngestionTimestamp(memory),
				summary: turn.updated_summary,
				lastUpdatedAt: Date.now(),
				messageCount: memory.messageCount + 1,
			};
			await this.saveConversationMemory(memoryUpdated);
			log.info('conversation_memory_updated', { fn: 'handleUnassignedCustomerMessage', memoryUpdated });
		} else {
			await this.bumpConversationMessageCount(memory);
		}

		log.info('conversation_turn', { convId, turn });

		// AI labelling: off the reply path, best-effort, only for labels the owner
		// gave an AI hint. See utils/ai-labelling.ts. Runs on every turn that gets
		// this far — an escalated or complaint turn is exactly what a label is for.
		this.ctx.waitUntil(
			applyAiLabels(this.env, this.supabase, {
				teamId,
				orgId: teamConfig?.org_id ?? null,
				conversationId: convId,
				currentMessage: userMessage,
				summary: turn?.updated_summary ?? memory.summary,
				recent: recentMessages,
			}),
		);

		// Persist any contact details the intent engine extracted from THIS message
		// BEFORE the answer prompt is built, so the same turn's "already on file"
		// section and data-collection ask reflect them — this is what stops the AI
		// re-asking for details the customer just gave. Fill-missing only; awaited
		// (not fire-and-forget) so the ordering holds.
		if (turn?.collected_contact) {
			const collected = sanitizeExtractedContactDetails(turn.collected_contact);
			await persistContactDetails(this.supabase, {
				conversationId: convId,
				teamId,
				details: collected,
				onCreated: (contactId) => this.announceLeadCreated(convId, teamId, contactId, collected),
			}).catch((error) => log.error('persist_intent_engine_contact_details_failed', { error }));
		}

		// Data-collection guard: the intent engine knows nothing about the team's
		// data-collection config, so letting its canned reply answer a greeting
		// while required details are still uncollected would silently skip the
		// "collect up front" timing — the conversation opener ("Hello") is exactly
		// when it must fire. While an ask is pending, those turns fall through
		// to the answer engine, whose system prompt carries the data-collection
		// section, so it greets AND asks in one reply. Offensive/irrelevant turns
		// keep the shortcut (never ask those for contact details). The known=null
		// pre-check is free and skips the contact read when collection is off.
		//
		// contact_info turns run the same guard, one step later in the same
		// exchange: this turn's details were persisted just above, so what's
		// still missing here is what the customer has genuinely not given yet —
		// and asking for it beats the intent engine's blind "how can I help?".
		// When nothing is left to ask, its reply stands and the turn never
		// reaches retrieval.
		let dataCollectionAskPending = false;
		if (turn && deferToDataCollectionAsk(turn.type) && turn.response && needsDataCollectionAsk(teamConfig?.data_collection_config, null)) {
			const known = await loadKnownCustomerDetails(this.supabase, convId).catch(() => null);
			dataCollectionAskPending = needsDataCollectionAsk(teamConfig?.data_collection_config, known);
		}

		// Booking, read from meaning. The keyword prefilter ran before the intent
		// engine and missed this message, but the model understood it as an
		// appointment request ("show me my bookngs", "can we do Monday
		// instead?"). Route it into the same booking flow, which answers from the
		// real calendar — the model's own words about times are never sent. A
		// request for a person or a complaint still wins: escalation is checked
		// first. Only possible when booking is on, since only then is the field
		// in the prompt.
		let bookingClaimedByIntent = false;
		if (turn?.booking && teamConfig?.is_booking_enabled === true && !shouldTriggerEscalation(turn)) {
			log.info('booking_intent_from_intent_engine', { fn: 'handleUnassignedCustomerMessage', convId, teamId, booking: turn.booking });
			bookingClaimedByIntent = await this.handleBookingFromIntent(convId, userMessage, teamId, turn.booking);
			this.bookingClaimedTurn = bookingClaimedByIntent;
		}

		// Credit ledger for the intent-preprocess call. When the turn itself is
		// sent to the customer it counts as the AI reply (1 credit, chat_reply);
		// otherwise the tokens are still recorded as an intent_preprocess row
		// (credits=0) so per-model consumption is fully auditable without
		// double-billing (enriched turns — and greeting turns handed to the
		// answer model by the data-collection guard — bill through the answer
		// model's own 1-credit row).
		const turnProducesReply = Boolean(
			turn &&
				!bookingClaimedByIntent &&
				!shouldTriggerEscalation(turn) &&
				turn.type !== 'enriched' &&
				turn.response &&
				!dataCollectionAskPending,
		);
		if (turn?.usage && teamConfig?.org_id) {
			this.ctx.waitUntil(
				logCreditUsageToLedger(this.supabase, {
					orgId: teamConfig.org_id,
					teamId,
					conversationId: convId,
					action: turnProducesReply ? 'chat_reply' : 'intent_preprocess',
					credits: turnProducesReply ? 1 : 0,
					inputTokens: turn.usage.inputTokens,
					outputTokens: turn.usage.outputTokens,
					aiModel: turn.model ?? null,
					// Which engine actually answered — 'openai' rows are turns taken by
					// the fallback while DeepSeek was down.
					aiFamily: turn.provider ?? 'deepseek',
				}),
			);
		}

		// The booking flow has replied (times, the customer's bookings, or a
		// question about them); nothing else answers this turn.
		if (bookingClaimedByIntent) {
			return true;
		}

		// The AI asked the customer what their complaint is (nobody was available
		// to take it): this message is the answer, whatever the intent engine
		// made of it on its own, so it files the ticket.
		if (turn) {
			const awaitingComplaint = await this.ctx.storage.get<ComplaintAwaitingDetails>(DO_STORAGE_KEYS.complaintAwaitingDetails);
			if (awaitingComplaint) {
				return await this.handleBehaviourEscalation(convId, teamId, turn, userMessage, awaitingComplaint);
			}
		}

		// The AI asked why the customer wants a person (nobody was available):
		// this message is the answer, so it rides the handoff into the ticket.
		const awaitingAgentReason = await this.ctx.storage.get<AgentRequestAwaitingReason>(DO_STORAGE_KEYS.agentRequestAwaitingReason);
		if (awaitingAgentReason) {
			// Asked once: whatever comes back is used, so the customer is never
			// asked the same question twice.
			await this.ctx.storage.delete(DO_STORAGE_KEYS.agentRequestAwaitingReason);
			if (Date.now() - awaitingAgentReason.askedAt <= AGENT_REQUEST_REASON_WINDOW_MS) {
				return await this.handleAgentRequestReason(convId, teamId, userMessage);
			}
		}

		if (turn && shouldTriggerEscalation(turn)) {
			// The intent engine decided the AI can't handle this on its own. What
			// happens next is driven by the owner's "When No Information is Available"
			// choice (agent_behaviour_config.behaviour_on_no_information) — EXCEPT an
			// explicit "talk to a human" request, which always routes to an agent.
			const fallbackMode = resolveFallbackMode(teamConfig);
			// Behaviour escalation (complaint intent, legal threat, sustained anger)
			// outranks the fallback mode entirely: a customer threatening to complain
			// must never be met with a polite decline, and the complaint must leave a
			// record even if an agent resolves it in the next minute.
			if (turn.behaviour_escalation === true) {
				return await this.handleBehaviourEscalation(convId, teamId, turn, userMessage);
			}
			// A sign-off or a decline ("thats it.", "no thanks") is never a request
			// for a person, whatever the intent model made of it. The ticket notice
			// ends "Is there anything else I can help you with?", and "thats it." is
			// the answer — but the model read it as an explicit agent request (QA
			// logs, 2026-09-28: explicit_agent_request_routing_to_human on it). Only
			// a message that literally asks for one (keyword match) overrides this.
			if ((isClosingRemark(userMessage) || isFollowUpDecline(userMessage)) && !isExplicitAgentRequest(userMessage)) {
				log.info('escalation_skipped_customer_is_signing_off', { convId, fallbackMode });
				return await this.triggerBotResponse({ convId, userMessage, teamId, turn, prefetchedTeamConfig: teamConfig });
			}
			// A model-inferred escalation ("that's it.", "thanks") on a conversation
			// whose ticket is still open. The customer already has their
			// ticket and was told so; escalating again only repeats the notice at
			// them. Only an explicit request for a person re-enters the queue.
			if (turn.explicit_agent_request !== true && (await findOpenTicketForConversation(this.supabase, convId))) {
				log.info('escalation_skipped_open_ticket_already_raised', { convId, fallbackMode });
				return await this.triggerBotResponse({ convId, userMessage, teamId, turn, prefetchedTeamConfig: teamConfig });
			}
			if (turn.explicit_agent_request === true || fallbackMode === 'escalate_to_human') {
				// Logged because this is the branch that decides whether a customer
				// waits for a person or is filed as a ticket, and the two detectors
				// behind the flag fail differently: `fromKeyword` says the phrase
				// matched literally, otherwise the intent engine read the meaning
				// (a typo, another language). A drop in one but not the other is
				// what a regression here looks like.
				if (turn.explicit_agent_request === true) {
					log.info('explicit_agent_request_routing_to_human', {
						convId,
						fallbackMode,
						fromKeyword: isExplicitAgentRequest(userMessage),
					});
					if (await this.maybeAskAgentRequestReason(convId, teamId, userMessage)) {
						return true;
					}
				}
				return await this.handleEscalationDetected(convId, teamId, turn);
			}
			if (fallbackMode === 'create_ticket') {
				return await this.handleCollectFallback(convId, teamId, turn);
			}
			// 'decline_politely' | 'custom_response': never route to a human. Hand the
			// turn to the answer engine, whose system prompt already carries the
			// owner's decline/custom no-answer wording (see gemini-templates.ts) — so
			// it attempts an answer and, failing that, replies in the configured tone.
			return await this.triggerBotResponse({ convId, userMessage, teamId, turn, prefetchedTeamConfig: teamConfig });
		}

		if (turn && turn.type !== 'enriched' && turn.response && !dataCollectionAskPending) {
			const sent = await this.sendBotReply(convId, turn.response);
			if (sent) {
				// Get the current conversation memory
				const current = await this.getConversationMemory(convId);
				// Update the conversation summary with the bot reply
				const memory: ConversationMemory = {
					summary: current.summary + '\n\n' + turn.response.trim(),
					lastUpdatedAt: Date.now(),
					messageCount: current.messageCount,
				};
				await this.saveConversationMemory(memory);
			}
			return sent;
		}

		return await this.triggerBotResponse({
			convId,
			userMessage,
			teamId,
			turn,
			prefetchedTeamConfig: teamConfig,
		});
	}

	/* ─────────────────────────── Chat booking ───────────────────────────
	 *
	 * The customer-facing side of appointment booking. Three dashboard calls
	 * (utils/booking-client) and one small state record (utils/booking-flow)
	 * do all the work; nothing here reasons about a calendar. The AI only ever
	 * relays times the dashboard handed out, and every hold/confirm is
	 * re-checked server-side against the business gate, the person's
	 * eligibility and the live calendar — a leaked key or a stale list cannot
	 * book past any of them.
	 *
	 * Runs BEFORE the intent engine and claims the turn (returns true) only
	 * when it produced the reply. Everything else falls through untouched:
	 * a business with booking off, a customer asking something unrelated
	 * mid-flow, a message that names no option.
	 */

	/**
	 * Set for the rest of the current request once the booking flow has
	 * produced this turn's reply; read by the post-reply steps that should not
	 * pile a second question onto it. Reset at the top of every inbound turn.
	 */
	private bookingClaimedTurn = false;

	/** A list of times or a hold is live in this conversation right now. */
	private async hasLiveBookingFlow(): Promise<boolean> {
		const state = await this.getBookingFlowState();
		if (!state) return false;
		if (state.stage === 'held') return !isHoldLapsed(state);
		return !isOfferStale(state);
	}

	/** Name / phone / email the customer volunteered in this conversation, most recent first. */
	private async detailsSaidInConversation(convId: string): Promise<{ name: string | null; phone: string | null; email: string | null }> {
		const found = { name: null as string | null, phone: null as string | null, email: null as string | null };
		try {
			const messages = await this.getMergedRecentMessages(convId);
			for (const message of [...messages].reverse()) {
				if (message.sender_type !== MESSAGE_SENDER_TYPE.USER) continue;
				const extracted = extractVolunteeredContactDetails(message.content ?? '');
				found.name ??= extracted.name?.trim() || null;
				found.phone ??= extracted.phone?.trim() || null;
				found.email ??= extracted.email?.trim() || null;
				if (found.name && found.phone && found.email) break;
			}
		} catch (error) {
			log.warn('details_said_in_conversation_failed', { fn: 'detailsSaidInConversation', convId, error });
		}
		return found;
	}

	private async getExternalApiFlowState(): Promise<ExternalApiFlowState | null> {
		try {
			return (await this.ctx.storage.get<ExternalApiFlowState>(DO_STORAGE_KEYS.externalApiFlow)) ?? null;
		} catch (error) {
			log.error('get_external_api_flow_state_failed', { fn: 'getExternalApiFlowState', error });
			return null;
		}
	}

	private async saveExternalApiFlowState(state: ExternalApiFlowState | null): Promise<void> {
		if (state) await this.ctx.storage.put(DO_STORAGE_KEYS.externalApiFlow, state);
		else await this.ctx.storage.delete(DO_STORAGE_KEYS.externalApiFlow);
	}

	private async getExternalApiCallLog(): Promise<CallLog> {
		try {
			return pruneCallLog((await this.ctx.storage.get<CallLog>(DO_STORAGE_KEYS.externalApiCalls)) ?? []);
		} catch (error) {
			log.error('get_external_api_call_log_failed', { fn: 'getExternalApiCallLog', error });
			return [];
		}
	}

	private async saveExternalApiCallLog(callLog: CallLog): Promise<void> {
		const recent = pruneCallLog(callLog);
		if (recent.length > 0) await this.ctx.storage.put(DO_STORAGE_KEYS.externalApiCalls, recent);
		else await this.ctx.storage.delete(DO_STORAGE_KEYS.externalApiCalls);
	}

	/**
	 * A reply that continues an External API request — the "yes"/"no" to a
	 * confirmation, or the short answer to "what is your order number?" — must
	 * reach the answer engine. Through the intent engine, a bare "yes" or
	 * "12345" can be classified as small talk and answered with a canned line,
	 * and the confirmation would never be read.
	 */
	private async continuesExternalApiRequest(userMessage: string, teamId: string): Promise<boolean> {
		const state = await this.getExternalApiFlowState();
		if (!state || state.teamId !== teamId || isFlowStale(state)) return false;
		if (state.stage === 'confirming' || state.stage === 'executing') return readConfirmation(userMessage) !== 'other';
		return userMessage.trim().length <= 80;
	}

	private async getBookingFlowState(): Promise<BookingFlowState | null> {
		try {
			return (await this.ctx.storage.get<BookingFlowState>(DO_STORAGE_KEYS.bookingFlow)) ?? null;
		} catch (error) {
			log.error('get_booking_flow_state_failed', { fn: 'getBookingFlowState', error });
			return null;
		}
	}

	private async saveBookingFlowState(state: BookingFlowState): Promise<void> {
		await this.ctx.storage.put(DO_STORAGE_KEYS.bookingFlow, state);
	}

	private async clearBookingFlowState(): Promise<void> {
		await this.ctx.storage.delete(DO_STORAGE_KEYS.bookingFlow);
	}

	/** A booking reply the AI should remember it gave, so later turns stay coherent. */
	private async sendBookingReply(
		convId: string,
		content: string,
		booking: { kind: string; appointmentId?: string | null; metadata?: Record<string, unknown> },
	): Promise<boolean> {
		const sent = await this.sendBotReply(convId, content, booking);
		if (sent) {
			const current = await this.getConversationMemory(convId);
			await this.saveConversationMemory({
				summary: `${current.summary}\n\n${content.trim()}`,
				lastUpdatedAt: Date.now(),
				messageCount: current.messageCount,
			});
		}
		return sent;
	}

	/**
	 * Decide whether this turn belongs to booking, and answer it if so.
	 *
	 * Order: a hold awaiting details, then a list awaiting a pick, then a fresh
	 * request. The flag gate comes first so a business that never enabled
	 * booking pays nothing — not even the string scan.
	 */
	/**
	 * Act on the intent engine's `booking` read. Same flow the keyword prefilter
	 * feeds, so everything the customer is then shown comes from the dashboard:
	 * new → real times (on the day named, if any), check/reschedule/cancel →
	 * the customer's real bookings. Returns false when the flow declines the
	 * turn (e.g. nobody bookable), and the ordinary answer takes over.
	 */
	private async handleBookingFromIntent(
		convId: string,
		userMessage: string,
		teamId: string,
		booking: NonNullable<ConversationTurnResult['booking']>,
	): Promise<boolean> {
		const dayHint = parseRequestedDay(userMessage) ?? (booking.day ? parseRequestedDay(booking.day) : null);
		if (booking.intent === 'new') {
			return this.offerBookingSlots(convId, teamId, {
				specialtyHint: detectBookingIntent(userMessage, true).specialtyHint,
				shown: [],
				paging: false,
				requestedDay: dayHint,
			});
		}
		return this.startManageFlow(convId, userMessage, teamId, booking.intent, { dayHint });
	}

	private async handleBookingTurn(
		convId: string,
		userMessage: string,
		teamId: string,
		teamConfig: GroupedTeamWithPlanLimit | null,
	): Promise<boolean> {
		const bookingEnabled = teamConfig?.is_booking_enabled === true;
		let state = await this.getBookingFlowState();

		if (state && state.teamId !== teamId) {
			// Cannot happen for a conversation that stays in one team; treated as
			// no state rather than acted on, because acting on it would hold a
			// slot in the wrong business.
			log.warn('booking_state_team_mismatch_discarded', { fn: 'handleBookingTurn', convId, stateTeamId: state.teamId, teamId });
			await this.clearBookingFlowState();
			state = null;
		}

		if (state?.stage === 'held') {
			return this.handleBookingHeldTurn(convId, userMessage, teamId, state);
		}

		if (state) {
			if (isOfferStale(state)) {
				log.info('booking_offer_stale_discarded', { fn: 'handleBookingTurn', convId, stage: state.stage, offeredAt: state.offeredAt });
				await this.clearBookingFlowState();
			} else if (state.stage === 'offered') {
				return this.handleBookingOfferedTurn(convId, userMessage, teamId, state);
			} else if (state.stage === 'manage_pick') {
				return this.handleManagePickTurn(convId, userMessage, teamId, state);
			} else if (state.stage === 'manage_lookup') {
				return this.handleManageLookupTurn(convId, userMessage, teamId, state);
			} else if (state.stage === 'manage_shown') {
				return this.handleManageShownTurn(convId, userMessage, teamId, state);
			} else if (state.stage === 'day_ask') {
				return this.handleDayAskTurn(convId, userMessage, teamId, state);
			} else if (state.stage === 'reschedule_confirm') {
				return this.handleRescheduleConfirmTurn(convId, userMessage, teamId, state);
			} else {
				return this.handleCancelConfirmTurn(convId, userMessage, teamId, state);
			}
		}

		// Cancelling or moving an existing booking. Not behind the booking
		// switch: a business that has stopped TAKING bookings must still let a
		// customer give one back (the dashboard refuses a MOVE when it is off).
		const manage = detectManageIntent(userMessage);
		if (manage) {
			log.info('booking_manage_intent_detected', { fn: 'handleBookingTurn', convId, teamId, action: manage });
			return this.startManageFlow(convId, userMessage, teamId, manage);
		}

		const intent = detectBookingIntent(userMessage, bookingEnabled);
		if (!intent.wantsBooking) return false;

		const requestedDay = parseRequestedDay(userMessage);
		log.info('booking_intent_detected', { fn: 'handleBookingTurn', convId, teamId, specialtyHint: intent.specialtyHint, requestedDay });
		return this.offerBookingSlots(convId, teamId, { specialtyHint: intent.specialtyHint, shown: [], paging: false, requestedDay });
	}

	/**
	 * Ask the dashboard what can be offered and print it as a numbered list.
	 * `shown` is everything already printed in this conversation, so a repeat
	 * request pages forward instead of repeating itself.
	 */
	private async offerBookingSlots(
		convId: string,
		teamId: string,
		input: {
			specialtyHint: string | null;
			shown: string[];
			paging: boolean;
			preface?: string;
			requestedDay?: RequestedDay | null;
			/** Offer times to MOVE this booking to; the pick reschedules instead of holding. */
			rescheduleOf?: ManagedAppointment | null;
			/** A whole week was asked for and the customer said "any day": offer the week's first times. */
			anyDayInWeek?: boolean;
		},
	): Promise<boolean> {
		const requestedDay = input.requestedDay ?? null;
		const rescheduleOf = input.rescheduleOf ?? null;

		// "Anything next week?" — a week is seven possible days, and the first
		// four times would all land on its first morning. Ask which day instead.
		if (requestedDay && isWeekOnly(requestedDay) && !input.anyDayInWeek) {
			await this.saveBookingFlowState({
				stage: 'day_ask',
				teamId,
				offeredAt: Date.now(),
				week: requestedDay,
				specialtyHint: input.specialtyHint,
				rescheduleOf,
			});
			return this.sendBookingReply(convId, buildDayQuestion(requestedDay), { kind: 'slot_offer', metadata: { booking: { askDay: requestedDay.label } } });
		}

		const result = await fetchSlots(this.env, {
			teamId,
			specialty: input.specialtyHint,
			// Moving a booking keeps the same person.
			resourceId: rescheduleOf?.resourceId ?? null,
			requestedDay: requestedDay
				? {
						...('weekday' in requestedDay ? { weekday: requestedDay.weekday } : {}),
						...('dayOffset' in requestedDay ? { dayOffset: requestedDay.dayOffset } : {}),
						...('weekOffset' in requestedDay && requestedDay.weekOffset ? { weekOffset: requestedDay.weekOffset } : {}),
					}
				: null,
		});

		if (!result.ok && requestedDay && result.code === 'outside_availability') {
			// Nothing on the day they asked for: say so, then offer the next
			// times rather than leaving them to guess another day.
			log.info('booking_requested_day_empty_falling_back', { fn: 'offerBookingSlots', convId, requestedDay });
			return this.offerBookingSlots(convId, teamId, {
				specialtyHint: input.specialtyHint,
				shown: [],
				paging: false,
				preface: `I don't have anything free ${dayOnPhrase(requestedDay)}.`,
				rescheduleOf,
			});
		}

		if (!result.ok) {
			if ('unreachable' in result && result.unreachable) {
				return this.escalateBookingFailure(convId, teamId, result.reason, 'Booking service unreachable while offering times');
			}
			if (result.code === 'no_resource' && input.specialtyHint) {
				// "Do you have a dentist?" in a clinic with none: the endpoint's
				// answer is the honest one, but the ordinary AI may know more
				// (a referral, a sister clinic), so let it take the turn.
				log.info('booking_no_resource_for_hint_falling_through', { fn: 'offerBookingSlots', convId, specialtyHint: input.specialtyHint });
				return false;
			}
			if (result.code === 'no_resource') {
				// Booking is on but nobody is bookable — a setup gap, not a
				// conversation. The knowledge base answers as it always did.
				log.warn('booking_enabled_but_no_bookable_resource', { fn: 'offerBookingSlots', convId, teamId });
				return false;
			}
			// team_disabled / platform_disabled / outside_availability / unavailable:
			// a sentence written for the customer, so it is said as-is.
			await this.clearBookingFlowState();
			return this.sendBookingReply(convId, result.reason, { kind: 'booking_failed', metadata: { booking: { code: result.code } } });
		}

		// Never offer the time they already hold as somewhere to move to.
		const options = buildOptions(result.resources, rescheduleOf ? [...input.shown, rescheduleOf.startsAt] : input.shown);
		if (options.length === 0) {
			log.info('booking_no_further_times', { fn: 'offerBookingSlots', convId, shown: input.shown.length });
			return this.sendBookingReply(convId, buildNoMoreTimesMessage(), { kind: 'booking_failed', metadata: { booking: { code: 'exhausted' } } });
		}

		const heading = rescheduleOf
			? `To move your booking on ${rescheduleOf.label}, here are the available times${requestedDay ? ` ${dayForPhrase(requestedDay)}` : ''}:`
			: requestedDay
				? `Here are the available times ${dayForPhrase(requestedDay)}:`
				: null;
		const text = (input.preface ? `${input.preface}\n\n` : '') + buildOfferMessage(options, input.paging, heading);
		const sent = await this.sendBookingReply(convId, text, {
			kind: 'slot_offer',
			// The widget renders these as tap-to-pick chips and sends `label` back
			// as the customer's message, so the chip says exactly what was
			// printed and pickOption reads it the same way as a typed reply.
			metadata: {
				booking: {
					options: options.map(({ index, label, resourceId, resourceName, startsAt, endsAt, timezone }) => ({
						index,
						label,
						resourceId,
						resourceName,
						startsAt,
						endsAt,
						timezone,
					})),
				},
			},
		});
		if (!sent) return false;

		await this.saveBookingFlowState({
			stage: 'offered',
			teamId,
			offeredAt: Date.now(),
			options,
			shown: [...input.shown, ...options.map((option) => option.startsAt)],
			specialtyHint: input.specialtyHint,
			rescheduleOf,
		});
		log.info('booking_slots_offered', { fn: 'offerBookingSlots', convId, teamId, count: options.length, paging: input.paging, rescheduling: Boolean(rescheduleOf) });
		return true;
	}

	/** The list is on screen; read the customer's pick. */
	private async handleBookingOfferedTurn(
		convId: string,
		userMessage: string,
		teamId: string,
		state: Extract<BookingFlowState, { stage: 'offered' }>,
	): Promise<boolean> {
		if (isDecline(userMessage)) {
			await this.clearBookingFlowState();
			log.info('booking_offer_declined', { fn: 'handleBookingOfferedTurn', convId });
			return this.sendBookingReply(convId, "No problem. Just let me know if you'd like to book a time later.", { kind: 'booking_cancelled' });
		}

		const picked = pickOption(userMessage, state.options);
		if (picked) {
			return state.rescheduleOf
				? this.askToConfirmReschedule(convId, teamId, picked, state.rescheduleOf, state)
				: this.holdPickedOption(convId, teamId, picked, state);
		}

		const rescheduleOf = state.rescheduleOf ?? null;

		// "Actually, cancel it" while a list is up. When the list is for moving
		// a booking, that booking is the one meant; otherwise look it up.
		const manage = detectManageIntent(userMessage);
		if (manage) {
			await this.clearBookingFlowState();
			return rescheduleOf ? this.proceedWithManaged(convId, userMessage, teamId, manage, rescheduleOf) : this.startManageFlow(convId, userMessage, teamId, manage);
		}

		// "Anything on Tuesday?" while the list is up: a different day, offered
		// fresh (the numbers restart, the old list is superseded).
		const requestedDay = parseRequestedDay(userMessage);
		if (requestedDay) {
			return this.offerBookingSlots(convId, teamId, { specialtyHint: state.specialtyHint, shown: [], paging: false, requestedDay, rescheduleOf });
		}

		if (wantsOtherTimes(userMessage)) {
			return this.offerBookingSlots(convId, teamId, { specialtyHint: state.specialtyHint, shown: state.shown, paging: true, rescheduleOf });
		}

		// Asking to book again while the list is up ("I want to book an
		// appointment") is not a question for the knowledge base — it is the
		// customer restarting, so the list is offered again from the top. A new
		// specialty restarts under that hint. Anything else — a question, small
		// talk — goes to the ordinary AI, and the list stays valid.
		const intent = detectBookingIntent(userMessage, true);
		if (intent.wantsBooking) {
			return this.offerBookingSlots(convId, teamId, { specialtyHint: intent.specialtyHint ?? state.specialtyHint, shown: [], paging: false });
		}

		return false;
	}

	/** Take the chosen time off the market and ask for what a booking needs. */
	private async holdPickedOption(
		convId: string,
		teamId: string,
		option: OfferedOption,
		state: Extract<BookingFlowState, { stage: 'offered' }>,
	): Promise<boolean> {
		const conversation = await getConversationById(this.supabase, convId).catch(() => null);
		const contactId = conversation?.contact_id ?? null;

		const held = await holdSlot(this.env, {
			teamId,
			resourceId: option.resourceId,
			startsAt: option.startsAt,
			conversationId: convId,
			contactId,
		});

		if (!held.ok) {
			if (held.code === 'unreachable') {
				return this.escalateBookingFailure(convId, teamId, held.reason, 'Booking service unreachable while holding a slot');
			}
			if (held.code === 'slot_taken' || held.code === 'outside_availability') {
				// Somebody took it between the list and the pick (or the list was
				// old). Say so and offer again, minus that time.
				log.info('booking_hold_refused_reoffering', { fn: 'holdPickedOption', convId, code: held.code });
				// Fresh list from the top minus the one that went, not the next
				// page: the other times they were just looking at are still good.
				return this.offerBookingSlots(convId, teamId, {
					specialtyHint: state.specialtyHint,
					shown: [option.startsAt],
					paging: false,
					preface: `Sorry, ${option.label} has just been taken.`,
				});
			}
			await this.clearBookingFlowState();
			return this.sendBookingReply(convId, held.reason, { kind: 'booking_failed', metadata: { booking: { code: held.code } } });
		}

		// What the customer typed in THIS conversation outranks the contact on
		// file. The contact is fill-missing across every conversation, so a
		// returning customer who gave a new number this time would otherwise be
		// confirmed against the old one — "we'll use 12345678" when they had just
		// typed 30704706.
		const [known, said] = await Promise.all([
			loadKnownCustomerDetails(this.supabase, convId).catch(() => null),
			this.detailsSaidInConversation(convId),
		]);
		const details = {
			name: said.name ?? known?.name?.trim() ?? null,
			phone: said.phone ?? known?.phone?.trim() ?? null,
			email: said.email ?? known?.email?.trim() ?? null,
		};

		const nextState: Extract<BookingFlowState, { stage: 'held' }> = {
			stage: 'held',
			teamId,
			heldAt: Date.now(),
			appointmentId: held.appointmentId,
			option: { ...option, startsAt: held.startsAt, endsAt: held.endsAt, timezone: held.timezone, resourceName: held.resourceName },
			holdExpiresAt: held.holdExpiresAt,
			shown: state.shown,
			specialtyHint: state.specialtyHint,
			detailsAsked: 1,
			patientName: details.name,
			patientPhone: details.phone,
			patientEmail: details.email,
		};
		await this.saveBookingFlowState(nextState);
		log.info('booking_slot_held', { fn: 'holdPickedOption', convId, appointmentId: held.appointmentId, startsAt: held.startsAt, detailsOnFile: hasRequiredDetails(details) });

		// A returning customer is asked to confirm, not to repeat themselves.
		const text = hasRequiredDetails(details)
			? `I've reserved ${option.label} with ${option.resourceName} for you. Shall I confirm the booking for ${details.name}${details.phone ? ` (${details.phone})` : ''}? Reply "yes" to confirm.`
			: buildHeldMessage(option);

		return this.sendBookingReply(convId, text, {
			kind: 'hold_taken',
			appointmentId: held.appointmentId,
			metadata: { booking: { startsAt: held.startsAt, endsAt: held.endsAt, timezone: held.timezone, holdExpiresAt: held.holdExpiresAt } },
		});
	}

	/** A slot is held; collect the details and confirm, or let it go. */
	private async handleBookingHeldTurn(
		convId: string,
		userMessage: string,
		teamId: string,
		state: Extract<BookingFlowState, { stage: 'held' }>,
	): Promise<boolean> {
		if (isHoldLapsed(state)) {
			// The dashboard would refuse the confirm; say why and start over.
			log.info('booking_hold_lapsed_reoffering', { fn: 'handleBookingHeldTurn', convId, appointmentId: state.appointmentId });
			await this.clearBookingFlowState();
			return this.offerBookingSlots(convId, teamId, {
				specialtyHint: state.specialtyHint,
				shown: [],
				paging: false,
				preface: 'That time was only held for a few minutes and has been released.',
			});
		}

		if (isDecline(userMessage)) {
			await this.releaseHeldSlot(convId, teamId, state);
			return this.sendBookingReply(convId, buildReleasedMessage(), { kind: 'booking_cancelled', appointmentId: state.appointmentId });
		}

		// Read this turn against the question that was asked, so a bare "Sara
		// Ahmed" counts as a name. Fill-missing: nothing already captured is
		// overwritten, and whatever is new is written to the contact as well.
		const extracted = extractVoicedContactDetails(userMessage, DETAILS_QUESTION);
		const details = {
			name: state.patientName ?? extracted.name?.trim() ?? null,
			phone: state.patientPhone ?? extracted.phone?.trim() ?? null,
			email: state.patientEmail ?? extracted.email?.trim() ?? null,
		};
		if (extracted.name || extracted.phone || extracted.email) {
			// Awaited, not fire-and-forget: the confirm below attaches the
			// conversation's contact to the appointment, and this is what creates
			// that contact for a first-time visitor.
			const bookingDetails = sanitizeExtractedContactDetails(extracted);
			await persistContactDetails(this.supabase, {
				conversationId: convId,
				teamId,
				details: bookingDetails,
				onCreated: (contactId) => this.announceLeadCreated(convId, teamId, contactId, bookingDetails),
			}).catch((error) =>
				log.error('persist_booking_contact_details_failed', { fn: 'handleBookingHeldTurn', convId, error }),
			);
		}

		const gaveSomething = Boolean(extracted.name || extracted.phone || extracted.email);
		const complete = hasRequiredDetails(details);

		if (complete && (gaveSomething || isAffirmation(userMessage) || state.patientName)) {
			return this.confirmHeldSlot(convId, teamId, { ...state, patientName: details.name, patientPhone: details.phone, patientEmail: details.email });
		}

		// Holding a NEW slot but changing an EXISTING booking: let the hold go
		// and deal with the booking they mean. A mere look-up ("do I have a
		// booking?") is not worth losing the slot they are in the middle of taking.
		const manage = detectManageIntent(userMessage);
		if (manage && manage !== 'check' && !gaveSomething) {
			await this.releaseHeldSlot(convId, teamId, state);
			return this.startManageFlow(convId, userMessage, teamId, manage);
		}

		const requestedDay = parseRequestedDay(userMessage);
		if (requestedDay && !gaveSomething) {
			await this.releaseHeldSlot(convId, teamId, state);
			return this.offerBookingSlots(convId, teamId, { specialtyHint: state.specialtyHint, shown: [], paging: false, requestedDay });
		}

		if (wantsOtherTimes(userMessage)) {
			await this.releaseHeldSlot(convId, teamId, state);
			return this.offerBookingSlots(convId, teamId, { specialtyHint: state.specialtyHint, shown: state.shown, paging: true });
		}

		// Not details, not a decline: a question ("is there parking?") goes to
		// the ordinary AI and the hold stays; a short non-answer is re-asked, up
		// to a limit, after which a person takes over rather than the customer
		// being nagged.
		const looksLikeQuestion = /\?\s*$/.test(userMessage) || userMessage.trim().length > 80;
		if (!gaveSomething && looksLikeQuestion) {
			return false;
		}

		if (state.detailsAsked >= MAX_DETAILS_ASKS) {
			log.info('booking_details_not_collected_escalating', { fn: 'handleBookingHeldTurn', convId, appointmentId: state.appointmentId });
			await this.releaseHeldSlot(convId, teamId, state);
			return this.escalateBookingFailure(
				convId,
				teamId,
				"I wasn't able to take your details, so let me get someone to help you finish the booking.",
				'Customer details not collected for a held appointment',
			);
		}

		await this.saveBookingFlowState({
			...state,
			detailsAsked: state.detailsAsked + 1,
			patientName: details.name,
			patientPhone: details.phone,
			patientEmail: details.email,
		});
		return this.sendBookingReply(convId, buildMissingDetailsQuestion(details), { kind: 'hold_taken', appointmentId: state.appointmentId });
	}

	/* ── Looking up / cancelling / moving an existing booking ──────────── */

	/**
	 * Find the customer's bookings and ask, list, or go straight to the one they
	 * have. The customer is recognised by this conversation's contact, by an
	 * earlier conversation from the same visitor, or by the phone / email they
	 * typed — so a customer who booked in this chat is found without being asked.
	 * `asked` counts the "which details did you book with?" questions already
	 * sent, so a miss after the customer answered asks again (up to
	 * MAX_DETAILS_ASKS) and then hands over, instead of looping.
	 */
	private async startManageFlow(
		convId: string,
		userMessage: string,
		teamId: string,
		action: LookupAction,
		extra: { phone?: string | null; email?: string | null; asked?: number; dayHint?: RequestedDay | null } = {},
	): Promise<boolean> {
		const conversation = await getConversationById(this.supabase, convId).catch(() => null);
		const said = await this.detailsSaidInConversation(convId);
		const result = await lookupAppointments(this.env, {
			teamId,
			contactId: conversation?.contact_id ?? null,
			visitorId: conversation?.visitor_id ?? null,
			phone: extra.phone ?? said.phone,
			email: extra.email ?? said.email,
		});
		if (!result.ok) {
			return this.escalateBookingFailure(convId, teamId, result.reason, 'Booking service unreachable while looking up a booking');
		}

		// A hold is a slot the customer is still in the middle of taking, not a
		// booking they have — a look-up only reports confirmed ones.
		const found = action === 'check' ? result.appointments.filter((item) => item.status === 'confirmed') : result.appointments;
		const items = found.map(toManagedAppointment);
		log.info('booking_manage_lookup', { fn: 'startManageFlow', convId, teamId, action, found: items.length });

		if (items.length === 0) {
			const asked = extra.asked ?? 0;
			if (asked >= MAX_DETAILS_ASKS) {
				await this.clearBookingFlowState();
				return this.escalateBookingFailure(
					convId,
					teamId,
					"I still can't find a booking under those details. Let me get someone to help you.",
					'Customer booking not found for lookup/cancel/reschedule',
				);
			}
			await this.saveBookingFlowState({ stage: 'manage_lookup', teamId, offeredAt: Date.now(), action, asked: asked + 1 });
			return this.sendBookingReply(convId, buildLookupQuestion(action, asked > 0), { kind: 'booking_failed', metadata: { booking: { code: 'not_found', action } } });
		}

		if (action === 'check') {
			await this.saveBookingFlowState({ stage: 'manage_shown', teamId, offeredAt: Date.now(), items });
			return this.sendBookingReply(convId, buildBookingDetailsMessage(items), {
				kind: 'booking_confirmed',
				appointmentId: items.length === 1 ? items[0].appointmentId : undefined,
				metadata: { booking: { lookup: true, appointments: items.map((i) => i.appointmentId) } },
			});
		}

		if (items.length > 1) {
			// "Today at 8" in the message may already single one out.
			const named = pickManaged(userMessage, items);
			if (named) return this.proceedWithManaged(convId, userMessage, teamId, action, named, extra.dayHint);
			await this.saveBookingFlowState({ stage: 'manage_pick', teamId, offeredAt: Date.now(), action, items });
			return this.sendBookingReply(convId, buildManagePickMessage(action, items), { kind: 'slot_offer', metadata: { booking: { action, appointments: items.map((i) => i.appointmentId) } } });
		}

		return this.proceedWithManaged(convId, userMessage, teamId, action, items[0], extra.dayHint);
	}

	private async proceedWithManaged(
		convId: string,
		userMessage: string,
		teamId: string,
		action: LookupAction,
		item: ManagedAppointment,
		/** The day the intent engine read, when the message's own words did not parse. */
		dayHint?: RequestedDay | null,
	): Promise<boolean> {
		if (action === 'check') {
			await this.saveBookingFlowState({ stage: 'manage_shown', teamId, offeredAt: Date.now(), items: [item] });
			return this.sendBookingReply(convId, buildBookingDetailsMessage([item]), {
				kind: 'booking_confirmed',
				appointmentId: item.appointmentId,
				metadata: { booking: { lookup: true, appointments: [item.appointmentId] } },
			});
		}
		if (action === 'cancel') {
			await this.saveBookingFlowState({ stage: 'cancel_confirm', teamId, offeredAt: Date.now(), item });
			return this.sendBookingReply(convId, buildCancelConfirmMessage(item), { kind: 'booking_cancelled', appointmentId: item.appointmentId, metadata: { booking: { pending: true } } });
		}
		// A day named in the same breath ("move it to Friday") narrows the offer.
		return this.offerBookingSlots(convId, teamId, {
			specialtyHint: null,
			shown: [],
			paging: false,
			requestedDay: parseRequestedDay(userMessage) ?? dayHint ?? null,
			rescheduleOf: item,
		});
	}

	private async handleManagePickTurn(
		convId: string,
		userMessage: string,
		teamId: string,
		state: Extract<BookingFlowState, { stage: 'manage_pick' }>,
	): Promise<boolean> {
		if (isDecline(userMessage)) {
			await this.clearBookingFlowState();
			return this.sendBookingReply(convId, 'No problem, nothing has been changed.', { kind: 'booking_cancelled' });
		}
		const picked = pickManaged(userMessage, state.items);
		if (!picked) return false;
		return this.proceedWithManaged(convId, userMessage, teamId, state.action, picked);
	}

	private async handleManageLookupTurn(
		convId: string,
		userMessage: string,
		teamId: string,
		state: Extract<BookingFlowState, { stage: 'manage_lookup' }>,
	): Promise<boolean> {
		if (isDecline(userMessage)) {
			await this.clearBookingFlowState();
			return this.sendBookingReply(convId, 'No problem. Let me know if you need anything else.', { kind: 'booking_cancelled' });
		}
		const extracted = extractVolunteeredContactDetails(userMessage);
		if (!extracted.phone && !extracted.email) {
			if (state.asked >= MAX_DETAILS_ASKS) {
				await this.clearBookingFlowState();
				return this.escalateBookingFailure(
					convId,
					teamId,
					"I wasn't able to find your booking from that. Let me get someone to help you.",
					'Customer booking not found for lookup/cancel/reschedule',
				);
			}
			await this.saveBookingFlowState({ ...state, asked: state.asked + 1 });
			return this.sendBookingReply(convId, 'Could you give me the phone number or email address the booking was made with?', { kind: 'booking_failed', metadata: { booking: { code: 'not_found' } } });
		}
		await this.clearBookingFlowState();
		return this.startManageFlow(convId, userMessage, teamId, state.action, {
			phone: extracted.phone ?? null,
			email: extracted.email ?? null,
			asked: state.asked,
		});
	}

	/**
	 * "Which day next week suits you?" was asked. A weekday is read as that day
	 * IN the week asked about ("Thursday" on a Wednesday means next week's, not
	 * tomorrow's); "any day" offers the week's first times; a different day
	 * ("tomorrow") is taken as given. Anything else goes back to the AI.
	 */
	private async handleDayAskTurn(
		convId: string,
		userMessage: string,
		teamId: string,
		state: Extract<BookingFlowState, { stage: 'day_ask' }>,
	): Promise<boolean> {
		const rescheduleOf = state.rescheduleOf ?? null;
		if (isDecline(userMessage)) {
			await this.clearBookingFlowState();
			return rescheduleOf
				? this.sendBookingReply(convId, buildKeptMessage(rescheduleOf), { kind: 'booking_confirmed', appointmentId: rescheduleOf.appointmentId })
				: this.sendBookingReply(convId, "No problem. Just let me know if you'd like to book a time later.", { kind: 'booking_cancelled' });
		}

		const said = parseRequestedDay(userMessage);
		let requestedDay: RequestedDay | null = null;
		let anyDayInWeek = false;
		if (said && 'weekday' in said) {
			requestedDay = { weekday: said.weekday, weekOffset: state.week.weekOffset, label: `${said.label.replace(/ next week$/, '')} ${state.week.label}` };
		} else if (said && 'dayOffset' in said) {
			requestedDay = said;
		} else if ((said && isWeekOnly(said)) || wantsAnyDay(userMessage)) {
			requestedDay = state.week;
			anyDayInWeek = true;
		}

		await this.clearBookingFlowState();
		if (!requestedDay) return false;
		return this.offerBookingSlots(convId, teamId, {
			specialtyHint: state.specialtyHint,
			shown: [],
			paging: false,
			requestedDay,
			rescheduleOf,
			anyDayInWeek,
		});
	}

	/**
	 * The customer's booking(s) are on screen after a look-up, with "keep it,
	 * move it, or cancel it?" underneath. "Move it to Friday" and "cancel
	 * please" act on the booking shown (asking which one when there are
	 * several); "keep it" / "no thanks" closes the loop. Anything else is a new
	 * question: the state is dropped and the ordinary AI answers it.
	 */
	private async handleManageShownTurn(
		convId: string,
		userMessage: string,
		teamId: string,
		state: Extract<BookingFlowState, { stage: 'manage_shown' }>,
	): Promise<boolean> {
		// Asking to see them again ("show me my booking details") while they are
		// on screen: look them up afresh rather than handing it to the AI, which
		// has no booking data and would say it cannot see any.
		if (detectManageIntent(userMessage) === 'check') {
			await this.clearBookingFlowState();
			return this.startManageFlow(convId, userMessage, teamId, 'check');
		}

		const action: ManageAction | null = detectManageAction(userMessage);
		if (action) {
			const item = state.items.length === 1 ? state.items[0] : pickManaged(userMessage, state.items);
			if (!item) {
				await this.saveBookingFlowState({ stage: 'manage_pick', teamId, offeredAt: Date.now(), action, items: state.items });
				return this.sendBookingReply(convId, buildManagePickMessage(action, state.items), {
					kind: 'slot_offer',
					metadata: { booking: { action, appointments: state.items.map((i) => i.appointmentId) } },
				});
			}
			await this.clearBookingFlowState();
			return this.proceedWithManaged(convId, userMessage, teamId, action, item);
		}

		await this.clearBookingFlowState();
		// "Keep it", "that's fine", "perfect": a short answer with no new question
		// in it. Anything longer, or asking something, goes to the AI instead.
		const keeps =
			!userMessage.includes('?') &&
			userMessage.trim().split(/\s+/).length <= 6 &&
			/\b(?:keep|fine|good|ok|okay|perfect|great|leave it)\b/i.test(userMessage);
		if (isDecline(userMessage) || keeps) {
			return this.sendBookingReply(convId, buildKeptAllMessage(state.items), { kind: 'booking_confirmed' });
		}
		return false;
	}

	private async handleCancelConfirmTurn(
		convId: string,
		userMessage: string,
		teamId: string,
		state: Extract<BookingFlowState, { stage: 'cancel_confirm' }>,
	): Promise<boolean> {
		if (isDecline(userMessage)) {
			await this.clearBookingFlowState();
			return this.sendBookingReply(convId, buildKeptMessage(state.item), { kind: 'booking_confirmed', appointmentId: state.item.appointmentId });
		}
		if (!isAffirmation(userMessage)) return false;

		await this.clearBookingFlowState();
		const result = await cancelAppointment(this.env, { teamId, appointmentId: state.item.appointmentId });
		if (!result.ok) {
			if (result.code === 'unreachable') {
				return this.escalateBookingFailure(convId, teamId, result.reason, 'Booking service unreachable while cancelling');
			}
			return this.sendBookingReply(convId, result.reason, { kind: 'booking_failed', appointmentId: state.item.appointmentId, metadata: { booking: { code: result.code } } });
		}
		log.info('booking_cancelled_by_customer', { fn: 'handleCancelConfirmTurn', convId, teamId, appointmentId: state.item.appointmentId });
		return this.sendBookingReply(convId, buildCancelledMessage(state.item), { kind: 'booking_cancelled', appointmentId: state.item.appointmentId });
	}

	/**
	 * The customer picked a new time for an existing booking. Nothing is moved
	 * yet: the change is shown as two lines — 1, the booking that will be
	 * cancelled; 2, the one that replaces it — and waits for a yes.
	 */
	private async askToConfirmReschedule(
		convId: string,
		teamId: string,
		option: OfferedOption,
		from: ManagedAppointment,
		state: Extract<BookingFlowState, { stage: 'offered' }>,
	): Promise<boolean> {
		await this.saveBookingFlowState({
			stage: 'reschedule_confirm',
			teamId,
			offeredAt: Date.now(),
			from,
			to: option,
			shown: state.shown,
			specialtyHint: state.specialtyHint,
		});
		log.info('booking_reschedule_confirm_asked', { fn: 'askToConfirmReschedule', convId, teamId, from: from.appointmentId, startsAt: option.startsAt });
		return this.sendBookingReply(convId, buildRescheduleConfirmMessage(from, option), {
			kind: 'slot_offer',
			appointmentId: from.appointmentId,
			metadata: { booking: { pending: true, rescheduleFrom: from.appointmentId, startsAt: option.startsAt, endsAt: option.endsAt, timezone: option.timezone } },
		});
	}

	/**
	 * "1 — cancel the old, 2 — book the new. Yes?" is on screen. Yes moves it
	 * (the dashboard cancels the old booking and writes the new one in one
	 * transaction); no keeps the booking as it is; "other times" goes back to
	 * the list. Anything else is a question for the ordinary AI, and the
	 * pending change stays on screen.
	 */
	private async handleRescheduleConfirmTurn(
		convId: string,
		userMessage: string,
		teamId: string,
		state: Extract<BookingFlowState, { stage: 'reschedule_confirm' }>,
	): Promise<boolean> {
		if (isDecline(userMessage)) {
			await this.clearBookingFlowState();
			log.info('booking_reschedule_declined', { fn: 'handleRescheduleConfirmTurn', convId, appointmentId: state.from.appointmentId });
			return this.sendBookingReply(convId, buildKeptMessage(state.from), { kind: 'booking_confirmed', appointmentId: state.from.appointmentId });
		}
		if (isAffirmation(userMessage)) {
			return this.reschedulePickedOption(convId, teamId, state.to, state.from, state);
		}

		const requestedDay = parseRequestedDay(userMessage);
		if (requestedDay) {
			return this.offerBookingSlots(convId, teamId, { specialtyHint: state.specialtyHint, shown: [], paging: false, requestedDay, rescheduleOf: state.from });
		}
		if (wantsOtherTimes(userMessage)) {
			return this.offerBookingSlots(convId, teamId, { specialtyHint: state.specialtyHint, shown: state.shown, paging: true, rescheduleOf: state.from });
		}
		return false;
	}

	/** The customer confirmed moving an existing booking to the time they picked. */
	private async reschedulePickedOption(
		convId: string,
		teamId: string,
		option: OfferedOption,
		from: ManagedAppointment,
		state: { specialtyHint: string | null },
	): Promise<boolean> {
		const result = await rescheduleAppointment(this.env, { teamId, appointmentId: from.appointmentId, startsAt: option.startsAt, conversationId: convId });
		if (!result.ok) {
			if (result.code === 'unreachable') {
				return this.escalateBookingFailure(convId, teamId, result.reason, 'Booking service unreachable while rescheduling');
			}
			if (result.code === 'slot_taken' || result.code === 'outside_availability') {
				return this.offerBookingSlots(convId, teamId, {
					specialtyHint: state.specialtyHint,
					shown: [option.startsAt],
					paging: false,
					preface: `Sorry, ${option.label} has just been taken.`,
					rescheduleOf: from,
				});
			}
			await this.clearBookingFlowState();
			return this.sendBookingReply(convId, result.reason, { kind: 'booking_failed', appointmentId: from.appointmentId, metadata: { booking: { code: result.code } } });
		}

		await this.clearBookingFlowState();
		log.info('booking_rescheduled_by_customer', { fn: 'reschedulePickedOption', convId, teamId, from: from.appointmentId, to: result.appointmentId, startsAt: result.startsAt });
		return this.sendBookingReply(convId, buildRescheduledMessage(from, option), {
			kind: 'booking_confirmed',
			appointmentId: result.appointmentId,
			metadata: { booking: { rescheduledFrom: from.appointmentId, startsAt: result.startsAt, endsAt: result.endsAt, timezone: result.timezone } },
		});
	}

	private async confirmHeldSlot(convId: string, teamId: string, state: Extract<BookingFlowState, { stage: 'held' }>): Promise<boolean> {
		const conversation = await getConversationById(this.supabase, convId).catch(() => null);
		const result = await confirmBooking(this.env, {
			teamId,
			appointmentId: state.appointmentId,
			patientName: state.patientName,
			patientPhone: state.patientPhone,
			patientEmail: state.patientEmail,
			contactId: conversation?.contact_id ?? null,
		});

		if (!result.ok) {
			if (result.code === 'unreachable') {
				return this.escalateBookingFailure(convId, teamId, result.reason, 'Booking service unreachable while confirming');
			}
			await this.clearBookingFlowState();
			if (result.code === 'slot_taken') {
				// The hold lapsed under us. The reason already says so; offer again.
				return this.offerBookingSlots(convId, teamId, { specialtyHint: state.specialtyHint, shown: [], paging: false, preface: result.reason });
			}
			return this.sendBookingReply(convId, result.reason, { kind: 'booking_failed', appointmentId: state.appointmentId, metadata: { booking: { code: result.code } } });
		}

		await this.clearBookingFlowState();
		log.info('booking_confirmed', { fn: 'confirmHeldSlot', convId, teamId, appointmentId: state.appointmentId, startsAt: state.option.startsAt });
		return this.sendBookingReply(convId, buildConfirmedMessage(state.option, { name: state.patientName, phone: state.patientPhone }), {
			kind: 'booking_confirmed',
			appointmentId: state.appointmentId,
			metadata: { booking: { startsAt: state.option.startsAt, endsAt: state.option.endsAt, timezone: state.option.timezone } },
		});
	}

	/** Hand a held slot back. Best effort: the hold expires on its own anyway. */
	private async releaseHeldSlot(convId: string, teamId: string, state: Extract<BookingFlowState, { stage: 'held' }>): Promise<void> {
		await this.clearBookingFlowState();
		const result = await confirmBooking(this.env, { teamId, appointmentId: state.appointmentId, release: true });
		log.info('booking_hold_released', { fn: 'releaseHeldSlot', convId, appointmentId: state.appointmentId, status: result.ok ? 'success' : 'error' });
	}

	/**
	 * The booking service could not be reached. Say so, then hand the customer
	 * to a person — a booking that quietly does nothing is worse than one that
	 * says it cannot right now.
	 */
	private async escalateBookingFailure(convId: string, teamId: string, customerMessage: string, reason: string): Promise<boolean> {
		await this.clearBookingFlowState();
		await this.sendBookingReply(convId, customerMessage, { kind: 'booking_failed', metadata: { booking: { code: 'unreachable' } } });
		const memory = await this.getConversationMemory(convId);
		log.warn('booking_failure_escalating', { fn: 'escalateBookingFailure', convId, teamId, reason });
		return this.executeEscalationHandoff(convId, teamId, {
			updated_summary: memory.summary.trim() || reason,
			reason,
			confidence: 1,
		});
	}

	/**
	 * When escalation is pending, update summary and retry assignment without LLM calls.
	 * @param convId - The conversation ID.
	 * @param conversationSummary - The conversation summary.
	 * @returns - The result of the pending escalation message.
	 */
	private async handlePendingEscalationMessage(convId: string, conversationSummary: string): Promise<boolean> {
		const conversation = await getConversationById(this.supabase, convId);
		if (!conversation) {
			log.error('conversation_not_found_for_escalation', { convId });
			return false;
		}

		if (conversation.assigned_agent_id) {
			await this.clearDoEscalationState();
			this.ctx.waitUntil(cancelDispatcherQueue(this.env, { teamId: conversation.team_id, conversationId: convId }));
			return false;
		}

		const existingEscalation = await this.getDoEscalationState();
		// If the escalation state is not found, we return false
		if (!existingEscalation) {
			log.info('escalation_state_not_found_returning_false', { convId });
			return false;
		}

		log.info('escalation_pending_skipping_intent_rag_retrying_assignment', { convId });
		await this.executeEscalationHandoff(convId, existingEscalation.teamId, {
			updated_summary: conversationSummary || existingEscalation.summary,
			reason: existingEscalation.reason,
			confidence: existingEscalation.confidence,
		});
		return true;
	}

	/**
	 * A bare "I want to talk to an agent" while nobody is available would be filed
	 * as a ticket that says nothing about what the customer needs. Ask once first.
	 *
	 * Asks only when all of these hold, and otherwise leaves the request to the
	 * normal handoff (the old behaviour):
	 *   - the message gives no reason (agent-request-reason.ts);
	 *   - nothing earlier in the conversation does either, so a customer who
	 *     already described the problem is not asked to repeat it;
	 *   - nobody could take the chat (with an agent free, they ask themselves);
	 *   - no ticket is open yet (a repeat request reuses it).
	 *
	 * @returns True when the question was sent and this turn is handled.
	 */
	private async maybeAskAgentRequestReason(convId: string, teamId: string, userMessage: string): Promise<boolean> {
		if (!isBareAgentRequest(userMessage)) return false;

		const current = userMessage.trim();
		const recent = await this.getMergedRecentMessages(convId).catch(() => []);
		const saidEarlier = recent
			.filter((message) => message.sender_type === MESSAGE_SENDER_TYPE.USER)
			.map((message) => (message.content ?? '').trim())
			.filter((content) => content && content !== current);
		if (saidEarlier.some(hasSubstantiveContent)) return false;

		if (await this.hasAssignableAgent(convId, teamId)) return false;
		if (await findOpenTicketForConversation(this.supabase, convId)) return false;

		await this.ctx.storage.put<AgentRequestAwaitingReason>(DO_STORAGE_KEYS.agentRequestAwaitingReason, { askedAt: Date.now() });
		const sent = await this.sendBotReply(convId, AGENT_REQUEST_REASON_QUESTION);
		if (!sent) {
			// Nothing reached the customer, so there is nothing for them to answer.
			await this.ctx.storage.delete(DO_STORAGE_KEYS.agentRequestAwaitingReason);
			return false;
		}
		log.info('agent_request_reason_requested', { fn: 'maybeAskAgentRequestReason', convId, status: 'success' });
		return true;
	}

	/**
	 * The customer answered "what can I help you with?". Hand over with their
	 * words as the reason, so the ticket (or the agent who claims the chat) opens
	 * on what they need. A sign-off ("no thanks") or the request repeated keeps
	 * the generic reason.
	 */
	private async handleAgentRequestReason(convId: string, teamId: string, customerMessage: string): Promise<boolean> {
		const reply = customerMessage.trim();
		// A sign-off, or the request repeated word for word, is not a reason.
		const declined = isBareAgentRequest(reply) || ((isClosingRemark(reply) || isFollowUpDecline(reply)) && !isExplicitAgentRequest(reply));
		const memory = await this.getConversationMemory(convId);
		const escalation: EscalationAssignmentMetadata = {
			reason: declined ? 'Customer asked for a human agent' : reply,
			confidence: 1,
			updated_summary: [memory.summary.trim(), declined ? '' : `Customer asked for a human agent. Reason given: ${reply}`]
				.filter(Boolean)
				.join('\n\n'),
		};
		log.info('agent_request_reason_received', { fn: 'handleAgentRequestReason', convId, declined, status: 'success' });
		await this.executeEscalationHandoff(convId, teamId, escalation);
		return true;
	}

	/**
	 * Handle escalation detected.
	 * @param convId - The conversation ID.
	 * @param teamId - The team ID.
	 * @param intent - The intent.
	 * @returns - The result of the escalation detected.
	 */
	private async handleEscalationDetected(convId: string, teamId: string, turn: ConversationTurnResult): Promise<boolean> {
		const memory = await this.getConversationMemory(convId);
		const escalationMetadata: EscalationAssignmentMetadata = {
			...toEscalationMetadata(turn),
			updated_summary: memory.summary.trim() || turn.reason,
		};

		log.info('escalation_detected', {
			convId,
			confidence: turn.confidence,
			reason: turn.reason,
		});

		await this.executeEscalationHandoff(convId, teamId, escalationMetadata);

		return true;
	}

	/**
	 * Behaviour escalation: the customer is complaining, threatening legal or
	 * regulatory action, or is sustainedly angry — as judged by the intent engine
	 * (Customer Service → "Detect complaints and frustration"), not by a literal
	 * keyword match.
	 *
	 * Unlike every other escalation path this raises the ticket IMMEDIATELY, then
	 * hands the conversation to a human. The ticket is the point: a complaint that
	 * an agent claims and resolves in two minutes still has to exist on the record
	 * afterwards, which the claim-based flow (ticket only on timeout) would never
	 * produce. The raised ticket travels with the escalation metadata so the queue
	 * watchdog and the no-agents path reuse it instead of opening a second one.
	 *
	 * One exception to "immediately": a bare "I want to complain" when nobody is
	 * available to take the chat. Then there is no one to hear the complaint
	 * live, so the AI first asks what happened and files the ticket on the reply
	 * (`awaiting`) — the team reads the actual complaint before calling the
	 * customer back, instead of "customer expresses intent to complain". With an
	 * agent available the handoff is immediate, as the agent can ask themselves.
	 *
	 * @param convId - The conversation ID.
	 * @param teamId - The team ID.
	 * @param turn - The intent-engine turn that judged the behaviour.
	 * @param customerMessage - What the customer wrote this turn. The ticket's
	 *   complaint text (the dashboard's "Customer complaint") is the intent
	 *   engine's complaint_details — the problem as described across the whole
	 *   conversation — and this message when that is blank. Never the model's
	 *   reasoning about why it escalated.
	 * @param awaiting - Set when this turn is the customer's description of a
	 *   complaint the AI asked about; it carries the original reason and topics.
	 * @returns Always true (the message is handled).
	 */
	private async handleBehaviourEscalation(
		convId: string,
		teamId: string,
		turn: ConversationTurnResult,
		customerMessage: string,
		awaiting?: ComplaintAwaitingDetails,
	): Promise<boolean> {
		const topics = awaiting?.topics.length ? awaiting.topics : turn.escalation_topics?.length ? turn.escalation_topics : ['complaint intent'];
		const reason = awaiting?.reason || turn.reason || 'Customer complaint detected';

		if (awaiting) {
			// Asked once: whatever came back is filed, so the customer is never
			// asked the same question twice.
			await this.ctx.storage.delete(DO_STORAGE_KEYS.complaintAwaitingDetails);
		} else if (turn.complaint_needs_details === true && !(await this.hasAssignableAgent(convId, teamId))) {
			await this.ctx.storage.put<ComplaintAwaitingDetails>(DO_STORAGE_KEYS.complaintAwaitingDetails, {
				reason,
				topics,
				askedAt: Date.now(),
			});
			await this.sendBotReply(convId, COMPLAINT_DETAILS_QUESTION);
			log.info('complaint_details_requested', { fn: 'handleBehaviourEscalation', convId, topics, status: 'success' });
			return true;
		}

		const memory = await this.getConversationMemory(convId);
		const conversation = await getConversationById(this.supabase, convId);
		const summary = turn.updated_summary?.trim() || memory.summary.trim() || reason || 'Customer complaint';

		log.info('behaviour_escalation_detected', { convId, topics, reason, afterDetails: Boolean(awaiting) });

		const ticket = await createSupportTicket(this.supabase, this.env, {
			conversationId: convId,
			teamId,
			guestEmail: conversation?.guest_email ?? null,
			summary,
			// The complaint as the customer described it across the conversation —
			// "I want to complain" after "I lost my bag today" must still file the
			// bag. Their own message when the model left it blank.
			reason: turn.complaint_details?.trim() || customerMessage.trim() || reason,
			source: 'ai_behaviour_escalation',
			triggerWords: topics,
			// One open complaint per conversation. The intent engine reads each
			// message in context, so everything the customer says after "I want to
			// complain" — including a bare "Sure." — reads as the same complaint
			// continuing and lands back here; without this each one filed its own
			// ticket, alert and email.
		});
		if (!ticket.ok && !ticket.disabled) {
			// The handoff matters more than the record — carry on to the human queue
			// and let the downstream paths raise their own ticket if it comes to that.
			// (Tickets switched off is not a failure: the handoff is all that happens.)
			log.error('create_support_ticket_failed', { fn: 'handleBehaviourEscalation', convId, error: ticket.error });
		}

		const escalationMetadata: EscalationAssignmentMetadata = {
			...toEscalationMetadata(turn),
			updated_summary: summary,
			trigger_words: topics,
			...(ticket.ok ? { raised_ticket: { id: ticket.ticketId, reference: ticket.ticketNumber } } : {}),
		};

		await this.executeEscalationHandoff(convId, teamId, escalationMetadata);
		return true;
	}

	/**
	 * Could a person take this conversation right now? The same pool rule as
	 * executeEscalationHandoff's admission gate: the matched agent group first,
	 * spilling over to the whole team when that group has nobody free.
	 * @param convId - The conversation ID.
	 * @param teamId - The team ID.
	 */
	private async hasAssignableAgent(convId: string, teamId: string): Promise<boolean> {
		const groupId = await resolveEscalationGroup(this.env, { teamId, conversationId: convId });
		if (groupId && (await countAssignableAgents(this.env, { teamId, groupId })) > 0) {
			return true;
		}
		return (await countAssignableAgents(this.env, { teamId, groupId: null })) > 0;
	}

	/**
	 * Fallback mode = 'create_ticket': the AI can't answer, so instead of routing
	 * to a live agent we open a support ticket for the team to follow up, then confirm
	 * to the customer. Reuses the same ticket primitive as the wait-timeout path
	 * (labelled with its own source), and never enqueues the dispatcher — so no
	 * agent-assignment attempt and no pending-escalation retry state is created.
	 * @param convId - The conversation ID.
	 * @param teamId - The team ID.
	 * @param turn - The intent-engine turn that triggered the fallback.
	 * @returns Always true (the message is handled).
	 */
	private async handleCollectFallback(convId: string, teamId: string, turn: ConversationTurnResult): Promise<boolean> {
		const memory = await this.getConversationMemory(convId);
		const conversation = await getConversationById(this.supabase, convId);
		const summary = memory.summary.trim() || turn.reason || 'Customer needs follow-up';
		const ticket = await createSupportTicket(this.supabase, this.env, {
			conversationId: convId,
			teamId,
			guestEmail: conversation?.guest_email ?? null,
			summary,
			reason: turn.reason || 'AI could not answer (fallback mode: collect)',
			source: 'ai_fallback_collect',
			// Custody never moves in this mode, so the customer can go on asking
			// and this path can fire again on the very next message. One open
			// ticket per conversation covers the whole exchange; the confirmation
			// below is still sent either way.
		});
		if (!ticket.ok && !ticket.disabled) {
			// A failed ticket must not leave the customer hanging — still confirm
			// below; the team also sees the conversation in the dashboard. With
			// tickets switched off the confirmation is still true (the team sees
			// the conversation), so it goes out unchanged.
			log.error('create_support_ticket_failed', { fn: 'collect', convId, error: ticket.error });
		}
		await this.sendBotReply(
			convId,
			"Thanks for reaching out! I've passed your request to our team and someone will follow up with you shortly.",
		);
		return true;
	}

	/**
	 * File the ticket for a question the AI answered with "I don't have that".
	 *
	 * Runs only in the owner's 'create_ticket' fallback mode, after the reply has
	 * already gone out (the customer is never kept waiting on ticket plumbing),
	 * and never touches custody: the conversation stays with the AI exactly as it
	 * was, which is what this mode means. The ticket is what makes the unmet need
	 * visible — before this, a question the knowledge base could not cover ended
	 * with an apology and nobody being told.
	 *
	 * De-duplicated twice over: an instance flag for two turns racing inside one
	 * Durable Object, and the authoritative DB check in createSupportTicket. Once
	 * the team resolves or closes the ticket, a later unanswered question opens a
	 * fresh one.
	 *
	 * @param convId - The conversation ID.
	 * @param teamId - The team ID.
	 * @param answerText - The reply just sent, used only when there is no summary.
	 */
	private async raiseNoAnswerTicket(convId: string, teamId: string, answerText: string): Promise<void> {
		if (this.noAnswerTicketInFlight) {
			log.info('no_answer_ticket_skipped_in_flight', { fn: 'raiseNoAnswerTicket', convId, status: 'skipped' });
			return;
		}
		this.noAnswerTicketInFlight = true;
		try {
			const memory = await this.getConversationMemory(convId);
			const conversation = await getConversationById(this.supabase, convId);
			const summary = memory.summary.trim() || answerText.trim() || 'Customer asked something the AI could not answer';
			const ticket = await createSupportTicket(this.supabase, this.env, {
				conversationId: convId,
				teamId,
				guestEmail: conversation?.guest_email ?? null,
				summary,
				reason: 'The AI had no information to answer the customer’s question',
				source: 'ai_fallback_no_answer',
			});
			if (!ticket.ok) {
				// Nothing to tell the customer — they already have their reply. The
				// conversation itself is still in the dashboard either way. Tickets
				// switched off is expected, not an error (createSupportTicket logged it).
				if (!ticket.disabled) {
					log.error('create_support_ticket_failed', { fn: 'raiseNoAnswerTicket', convId, error: ticket.error });
				}
				return;
			}
			log.info('no_answer_ticket_raised', {
				fn: 'raiseNoAnswerTicket',
				convId,
				ticketId: ticket.ticketId,
				ticketNumber: ticket.ticketNumber,
				deduped: ticket.deduped === true,
				status: ticket.deduped === true ? 'skipped' : 'success',
			});
		} catch (error) {
			log.error('raise_no_answer_ticket_failed', { fn: 'raiseNoAnswerTicket', convId, error });
		} finally {
			this.noAnswerTicketInFlight = false;
		}
	}

	/**
	 * Send bot reply.
	 * @param convId - The conversation ID.
	 * @param content - The content of the message.
	 * @returns - The result of the bot reply.
	 */
	private async sendBotReply(
		convId: string,
		content: string,
		booking?: { kind: string; appointmentId?: string | null; metadata?: Record<string, unknown> },
	): Promise<boolean> {
		// House style: nothing the assistant says carries an em dash, whichever
		// path (intent engine, canned notice, booking flow) wrote it.
		content = stripEmDashes(content);
		const messageId = getUuidV7();
		const messageKey = buildMessageKey({ messageId });
		const saved = await this.saveMessageToDo({
			messageKey,
			messageId,
			convId,
			content,
			sender_type: MESSAGE_SENDER_TYPE.BOT,
			created_at: Date.now(),
			sender_id: null, // why null? because the message is from the bot
			booking,
		});
		if (saved) {
			this.notifyNewMessage({
				message_id: messageId,
				conversationId: convId,
			});
			this.broadcastMessageToTeamAgents(convId, messageId, MESSAGE_SENDER_TYPE.BOT);
			this.deliverToChannel(convId, content, 'automated');
		}
		return saved;
	}

	/**
	 * Execute escalation handoff.
	 * @param convId - The conversation ID.
	 * @param teamId - The team ID.
	 * @param escalation - The escalation metadata.
	 * @returns - The result of the escalation handoff.
	 */
	private async executeEscalationHandoff(
		convId: string,
		teamId: string,
		escalation?: EscalationAssignmentMetadata,
		groupId?: string | null,
	): Promise<boolean> {
		await this.clearDoEscalationState();

		// Custody moves FIRST, before any routing lookup, availability probe,
		// visitor message or dispatcher call. Everything downstream reads
		// assignment_status to decide whether the bot may answer, so leaving the
		// write until last is what let the AI keep talking over a handover the
		// customer had already asked for — and let that second message escalate
		// a second time. The write is conditional, so it is also the gate that
		// makes a repeated request ("can I speak to someone?" twice) a no-op.
		const handover = await this.requestHandoverCustody(convId, escalation);
		if (handover === 'already_assigned') {
			log.info('escalation_skipped_conversation_already_assigned', { fn: 'executeEscalationHandoff', convId });
			this.ctx.waitUntil(cancelDispatcherQueue(this.env, { teamId, conversationId: convId }));
			return true;
		}
		if (handover === 'already_waiting') {
			// A handover is already pending — one waiting entry, one confirmation,
			// one alert. Handled, but deliberately silent.
			log.info('escalation_skipped_handover_already_pending', { fn: 'executeEscalationHandoff', convId });
			return true;
		}
		if (handover === 'failed') {
			log.error('escalation_custody_write_failed', { fn: 'executeEscalationHandoff', convId });
			return this.failEscalationHandoff(convId, teamId, escalation, { notifyCustomer: false });
		}

		// Deterministic group routing: unless a group was explicitly given,
		// match the conversation's channel/labels against the team's agent
		// groups. Null → whole team pool.
		const resolvedGroupId = groupId ?? (await resolveEscalationGroup(this.env, { teamId, conversationId: convId }));

		// Admission gate: the queue is a place to wait for a person, so it only
		// makes sense to enter it when a person could actually claim it. With
		// nobody available, waiting out the window would just delay the same
		// outcome — go straight to the team's no-agents policy instead.
		//
		// Groups narrow the pool, they never shrink the team: a matched group
		// with nobody free spills over to the whole team rather than reporting
		// "no agents available" while the rest of the team is online. Same rule
		// the dashboard runtime applies (lib/ai/escalation.ts).
		let targetGroupId = resolvedGroupId;
		let assignableAgents = await countAssignableAgents(this.env, { teamId, groupId: targetGroupId });
		if (assignableAgents === 0 && targetGroupId) {
			log.info('group_pool_empty_spilling_over_to_team', { fn: 'executeEscalationHandoff', convId, groupId: targetGroupId });
			targetGroupId = null;
			assignableAgents = await countAssignableAgents(this.env, { teamId, groupId: null });
		}
		if (assignableAgents === 0) {
			log.info('no_agents_available_to_claim_skipping_queue', { convId });
			return await this.handleNoAgentsAvailable(convId, teamId, escalation);
		}

		// Only now, with a person who could actually take it, does the customer
		// get told they are being connected — saying it before the admission gate
		// would contradict the no-agents notice that follows it.
		await this.sendSystemMessage(convId, buildConnectingMessage(escalation?.raised_ticket));

		const dispatcherId = this.env.AGENT_DISPATCHER?.idFromName(teamId);
		const dispatcherStub = this.env.AGENT_DISPATCHER?.get(dispatcherId!);

		try {
			const response = await dispatcherStub?.fetch(
				new Request('https://internal/enqueue', {
					method: 'POST',
					headers: { 'Content-Type': 'application/json' },
					body: JSON.stringify({
						conversationId: convId,
						teamId,
						groupId: targetGroupId,
						escalationMetadata: escalation,
						escalatedAt: Date.now(),
					}),
				}),
			);

			if (!response?.ok) {
				log.error('enqueue_escalation_failed', { httpStatus: response?.status });
				return this.failEscalationHandoff(convId, teamId, escalation, { notifyCustomer: true });
			}

			this.broadcast({
				type: 'escalation_queued',
				conversationId: convId,
			});

			return true;
		} catch (error) {
			log.error('enqueue_escalation_failed', { error });
			return this.failEscalationHandoff(convId, teamId, escalation, { notifyCustomer: true });
		}
	}

	/**
	 * Claim the handover in PostgreSQL. Split out so the transition itself has
	 * one implementation and one log line, whichever escalation path called it.
	 */
	private async requestHandoverCustody(convId: string, escalation?: EscalationAssignmentMetadata): Promise<HandoverRequestOutcome> {
		const outcome = await requestConversationHandover(this.supabase, convId, escalation);
		log.info('handover_custody_requested', { fn: 'requestHandoverCustody', convId, outcome });
		return outcome;
	}

	/**
	 * The handover could not be completed. Put custody back with the AI (a
	 * conversation left 'queued' with no dispatcher entry has no wait window, no
	 * ticket and no alert — it is stuck on "Waiting for an agent" forever), and
	 * re-arm the retry so the next customer message, or the escalation alarm,
	 * tries again.
	 *
	 * The retry state is stored HERE rather than at each call site because
	 * executeEscalationHandoff clears it on entry: a caller that forgot to
	 * restore it silently dropped the customer's request for a human.
	 */
	private async failEscalationHandoff(
		convId: string,
		teamId: string,
		escalation: EscalationAssignmentMetadata | undefined,
		options: { notifyCustomer: boolean },
	): Promise<boolean> {
		await revertConversationHandoverRequest(this.supabase, convId);
		if (escalation) {
			await this.persistDoEscalationState(teamId, escalation);
		}
		if (options.notifyCustomer) {
			await this.sendSystemMessage(convId, 'Sorry, we are having trouble connecting to our queue. Please try again.');
		}
		return false;
	}

	/**
	 * Nobody is available to take the conversation: raise a support ticket, tell
	 * the customer plainly, and mark the handoff as ended in a ticket
	 * ('timeout' — the same end state as a wait that nobody claimed). The
	 * conversation stays unassigned in the Unassigned inbox, so an agent coming
	 * back can still pick it up.
	 * @param convId - The conversation ID.
	 * @param teamId - The team ID.
	 * @param escalation - The escalation metadata, when the AI recorded one.
	 * @returns - Always true: the handoff was handled, just not by a person.
	 */
	private async handleNoAgentsAvailable(convId: string, teamId: string, escalation?: EscalationAssignmentMetadata): Promise<boolean> {
		const memory = await this.getConversationMemory(convId);
		const conversation = await getConversationById(this.supabase, convId);
		const summary = escalation?.updated_summary?.trim() || memory.summary.trim() || 'Customer asked for a human agent';

		// Behaviour escalation already raised (and announced) a ticket for this
		// conversation — reuse it rather than opening a second for the same event.
		const alreadyRaised = escalation?.raised_ticket;
		const ticket = alreadyRaised
			? // customerEmailed stays false so the customer is still TOLD in chat that
				// nobody is available — the emails for this ticket already went out at
				// creation time, and this is an in-chat notice, not a second email.
				({
					ok: true,
					ticketId: alreadyRaised.id,
					ticketNumber: alreadyRaised.reference ?? alreadyRaised.id,
					customerEmailed: false,
				} as const)
			: await createSupportTicket(this.supabase, this.env, {
					conversationId: convId,
					teamId,
					guestEmail: conversation?.guest_email ?? null,
					summary,
					reason: escalation?.reason || 'Customer asked for a human agent while no agents were available',
					source: 'no_agents_available',
					triggerWords: escalation?.trigger_words,
					// A handover that ends in 'timeout' is re-admitted to the queue on
					// the next ask (requestConversationHandover), so this path repeats
					// too — reuse the open ticket rather than filing another.
				});
		// Ticket creation is switched off for this business: no ticket, so the
		// conversation ends this handoff in 'timeout' (the Unassigned inbox) and the
		// customer is told it is waiting there — not that a ticket exists.
		const ticketsDisabled = !ticket.ok && ticket.disabled === true;
		if (!ticket.ok && !ticketsDisabled) {
			// A failed ticket must not leave the customer hanging — still tell them
			// the team has it; the conversation is in the dashboard either way.
			log.error('create_support_ticket_failed', { fn: 'handleNoAgentsAvailable', convId, error: ticket.error });
		}

		// The handover was already claimed in Postgres before the availability
		// probe ran, so this is a transition out of 'queued', not into it. It has
		// to land: a conversation left 'queued' with nothing watching it has no
		// wait window and no ticket behind it — the stuck "Waiting for an agent"
		// state. If the write fails, hand custody back to the AI and let the
		// escalation retry run rather than leaving the customer in silence.
		const endedInTicket = await updateConversationAssignmentStatus(this.supabase, convId, 'timeout');
		if (!endedInTicket) {
			// Custody goes back to the AI rather than being re-queued: the ticket
			// below already exists and the customer is about to be told about it,
			// so a retry would only file a second one for the same request.
			log.error('no_agents_timeout_write_failed_reverting_custody', { fn: 'handleNoAgentsAvailable', convId });
			await revertConversationHandoverRequest(this.supabase, convId);
		}

		// Always sent, even when the dashboard also emails its "Ticket Created"
		// template. This is the in-chat receipt: it carries the reference the
		// customer quotes back, and the widget's typical visitor has no email on
		// file at all (guest_email NULL), so skipping it told them nothing. The
		// reply channel is deliberately not named for the same reason — we cannot
		// promise an email to someone who never gave us one.
		const ticketRef = ticket.ok ? ticket.ticketNumber : null;
		await this.sendSystemMessage(
			convId,
			ticketsDisabled
				? buildNoAgentsNoTicketMessage()
				: ticket.ok && 'deduped' in ticket && ticket.deduped
					? buildTicketAlreadyOpenMessage(ticketRef)
					: buildTicketRaisedMessage(ticketRef),
		);

		this.broadcast({ type: 'escalation_queued', conversationId: convId });

		// The conversation stays OPEN. Closing it here cut the customer off
		// mid-chat and skipped the post-chat ladder entirely — no "anything
		// else?", no rating. 'timeout' hands it back to the AI (utils/handover-state),
		// which keeps answering; isAiOwnedEnding then lets the nudge → CSAT → idle
		// close run as for any AI-handled chat. A second ask for a person reuses
		// the open ticket (createSupportTicket reuses it).
		log.info('conversation_returned_to_ai_after_ticket', {
			fn: 'handleNoAgentsAvailable',
			convId,
			ticketNumber: ticket.ok ? ticket.ticketNumber : null,
			status: endedInTicket ? 'success' : 'error',
		});
		return true;
	}

	/**
	 * Trigger bot response.
	 * @param convId - The conversation ID.
	 * @param userMessage - The user message.
	 * @param teamId - The team ID.
	 * @param intent - The intent.
	 * @returns - The result of the bot response.
	 */
	private async triggerBotResponse({
		convId,
		userMessage,
		teamId,
		turn,
		prefetchedTeamConfig,
	}: {
		convId: string;
		userMessage: string;
		teamId: string;
		turn?: ConversationTurnResult | null;
		/**
		 * The team config the caller already loaded for this message. Passing it
		 * saves a metadata-DO roundtrip (and its DB read), and — the reason it
		 * matters here — makes the escalation branch and the post-answer no-answer
		 * gate read ONE config per turn, so an owner saving the fallback mode
		 * mid-message cannot have the two halves of the same turn disagree.
		 */
		prefetchedTeamConfig?: GroupedTeamWithPlanLimit | null;
	}): Promise<boolean> {
		try {
			const apiKey = this.env.GEMINI_API_KEY ?? this.env.GEMINI_KEY;
			if (!apiKey) {
				log.error('gemini_api_key_or_gemini_key_not_configured');
				throw new Error('GEMINI_API_KEY or GEMINI_KEY is not configured');
			}

			log.info('sending_typing_indicator_to_user', { convId, userMessage });
			this.sendToRole(
				{
					type: 'typing',
					conversationId: convId,
					is_typing: true,
					sender_type: MESSAGE_SENDER_TYPE.BOT,
				},
				MESSAGE_SENDER_TYPE.USER,
			);

			// Conversation history is Durable-Object-specific (merged DO storage +
			// Supabase), so it's assembled here and handed to the shared engine. On a
			// turn that already carries a running summary we skip history — the
			// summary stands in for it.
			let history: Pick<MessageRecord, 'content' | 'sender_type'>[] = [];
			if (!turn?.updated_summary) {
				const recentMessages = await this.getMergedRecentMessages(convId);
				history = recentMessages.filter(
					(message) => !(message.sender_type === MESSAGE_SENDER_TYPE.USER && message.content.trim() === userMessage.trim()),
				);
			}

			// Team config feeds the plan gate inside the engine and the credit ledger
			// (org_id) below. Known contact details feed the data-collection prompt
			// (only ask for what's still missing; never re-ask what's on file).
			const [teamConfig, known] = await Promise.all([
				prefetchedTeamConfig !== undefined ? Promise.resolve(prefetchedTeamConfig) : getTeamConfigFromMetadataDO(this.env, teamId),
				loadKnownCustomerDetails(this.supabase, convId).catch(() => null),
			]);

			// Retrieval + image resolution + plan gating + generateAnswer all live in
			// the shared answer engine — the SAME code path the stateless `/ai/answer`
			// test route uses, so the two can never diverge. Side effects
			// (save/credit/broadcast) stay here in the DO, below.
			const answerStart = Date.now();
			const [externalApiState, externalApiCalls] = await Promise.all([this.getExternalApiFlowState(), this.getExternalApiCallLog()]);
			const answer = await generateChatAnswer({
				env: this.env,
				supabase: this.supabase,
				apiKey,
				teamId,
				message: userMessage,
				turn: turn ?? null,
				history,
				teamConfig,
				known,
				externalApi: {
					conversationId: convId,
					state: externalApiState,
					callLog: externalApiCalls,
					persistState: (state) => this.saveExternalApiFlowState(state),
				},
			});
			if (answer.externalApi) {
				// The flow state was already stored by the engine (persistState).
				await this.saveExternalApiCallLog(answer.externalApi.callLog);
				for (const call of answer.externalApi.calls) {
					this.ctx.waitUntil(recordOperationCall(this.env, call.operationId, call));
				}
			}
			log.info('answer_generated', { durationMs: Date.now() - answerStart });
			log.info('generated_answer', { convId, usedKnowledge: answer.usedKnowledge });

			// Fallback contact capture: when the intent engine did not extract contact
			// details (it timed out / failed, or found none), persist whatever the
			// answer model pulled from the customer's message instead. Fill-missing,
			// so it never overwrites a value already captured this turn. Custom
			// data-collection fields go through regardless — the intent engine does
			// not extract those, so the answer model is their only source.
			const fallbackContact = turn?.collected_contact ? {} : (answer.collectedContact ?? {});
			const capturedDetails = {
				...fallbackContact,
				...(answer.collectedCustomFields ? { extra: answer.collectedCustomFields } : {}),
			};
			if (capturedDetails.name || capturedDetails.email || capturedDetails.phone || capturedDetails.extra) {
				this.ctx.waitUntil(
					persistContactDetails(this.supabase, {
						conversationId: convId,
						teamId,
						details: capturedDetails,
						onCreated: (contactId) => this.announceLeadCreated(convId, teamId, contactId, capturedDetails),
					}),
				);
			}

			this.sendToRole(
				{
					type: 'typing',
					conversationId: convId,
					is_typing: false,
					sender_type: MESSAGE_SENDER_TYPE.BOT,
				},
				MESSAGE_SENDER_TYPE.USER,
			);

			const messageId = getUuidV7(); // why uuidv7? because it's a unique identifier for the message and it's faster than a random UUID as it is chronological
			log.info('trigger_bot_response_message_id', { messageId });
			const messageKey = buildMessageKey({ messageId });
			const answerContent = answer.text;
			const saved = await this.saveMessageToDo({
				messageKey,
				messageId,
				convId,
				content: answerContent,
				sender_type: MESSAGE_SENDER_TYPE.BOT,
				created_at: Date.now(),
				sender_id: null,
			});
			if (saved) {
				this.notifyNewMessage({
					message_id: messageId,
					conversationId: convId,
				});
				this.broadcastMessageToTeamAgents(convId, messageId, MESSAGE_SENDER_TYPE.BOT, teamId);
				// Push the answer out to the conversation's external channel too —
				// same as sendBotReply. Without this a knowledge-based answer is only
				// ever visible in the dashboard: the widget gets it via
				// notifyNewMessage, but a WhatsApp/Instagram/Telegram customer sees
				// nothing (greetings went out, real answers did not).
				this.deliverToChannel(convId, answerContent, 'automated');
				// Credit ledger: 1 credit per customer-visible AI reply, with the
				// generation call's token usage for per-model auditing.
				if (teamConfig?.org_id) {
					this.ctx.waitUntil(
						logCreditUsageToLedger(this.supabase, {
							orgId: teamConfig.org_id,
							teamId,
							conversationId: convId,
							action: 'chat_reply',
							credits: 1,
							inputTokens: answer.usage.inputTokens,
							outputTokens: answer.usage.outputTokens,
							thinkingTokens: answer.usage.thinkingTokens,
							aiModel: answer.model,
							aiFamily: 'gemini',
						}),
					);
				}
				// Get the current conversation memory
				const current = await this.getConversationMemory(convId);
				await this.saveConversationMemory({
					...withFirstIngestionTimestamp(current),
					summary: current.summary + '\n\n' + answerContent,
					lastUpdatedAt: Date.now(),
					messageCount: current.messageCount + 1,
				});

				// "When No Information is Available → Create a ticket", applied to
				// the turn that ACTUALLY came up empty. The escalation branch
				// upstream only sees the intent engine's verdict, formed before
				// retrieval ran; this is the same owner setting judged after the
				// answer exists. Deliberately silent: the reply above already told
				// the customer, in their own language and the business's tone, that
				// the answer isn't available — a second canned line would be the bot
				// saying it twice.
				if (
					shouldRaiseNoAnswerTicket({
						fallbackMode: resolveFallbackMode(teamConfig),
						noAnswer: answer.noAnswer,
						sufficiency: answer.sufficiency,
						hasQuestion: answer.hasQuestion,
					})
				) {
					this.ctx.waitUntil(this.raiseNoAnswerTicket(convId, teamId, answerContent));
				}
			}
			return true;
		} catch (err) {
			log.error('bot_response_failed', { error: err });
			return false;
		}
	}

	/**
	 * Ensure the conversation metadata is stored in the Durable Object
	 * @param convId - The conversation ID
	 * @param teamId - The team ID
	 * @returns - The conversation metadata
	 */
	private async ensureConversationMeta(convId: string, teamId?: string): Promise<void> {
		if (!convId) {
			log.warn('conversation_id_is_required', { fn: 'ensureConversationMeta' });
			return;
		}

		if (this.cachedConvId !== convId) {
			await this.ctx.storage.put(DO_STORAGE_KEYS.convId, convId);
			this.cachedConvId = convId;
		}

		if (teamId && this.cachedTeamId !== teamId) {
			log.info('conversation_team_resolved', { fn: 'ensureConversationMeta', teamId });
			await this.ctx.storage.put(DO_STORAGE_KEYS.teamId, teamId);
			this.cachedTeamId = teamId;
		}

		const lastTypingAt = await this.ctx.storage.get<number>(DO_STORAGE_KEYS.lastTypingAt);
		if (!lastTypingAt) {
			log.info('last_typing_not_set_setting_now', { fn: 'ensureConversationMeta' });
			await this.ctx.storage.put(DO_STORAGE_KEYS.lastTypingAt, Date.now());
		}

		log.info('scheduling_next_alarm', { fn: 'ensureConversationMeta' });
		await this.scheduleNextAlarm();
	}

	/**
	 * Get the stored conversation ID from the Durable Object
	 * @returns - The stored conversation ID
	 */
	private async getStoredConvId(): Promise<string | null> {
		if (this.cachedConvId) {
			return this.cachedConvId;
		}

		const convId = await this.ctx.storage.get<string>(DO_STORAGE_KEYS.convId);
		if (convId) {
			this.cachedConvId = convId;
		}

		return this.cachedConvId ?? null;
	}

	/**
	 * Get the stored team ID from the Durable Object
	 * @returns - The stored team ID
	 */
	private async getStoredTeamId(): Promise<string | null> {
		if (this.cachedTeamId) {
			return this.cachedTeamId;
		}

		const teamId = await this.ctx.storage.get<string>(DO_STORAGE_KEYS.teamId);
		if (teamId) {
			this.cachedTeamId = teamId;
		}

		return this.cachedTeamId ?? null;
	}

	/**
	 * Get the stored escalation state from the Durable Object
	 * @returns - The stored escalation state
	 */
	private async getDoEscalationState(): Promise<DoEscalationState | null> {
		try {
			return (await this.ctx.storage.get<DoEscalationState>(DO_STORAGE_KEYS.escalationPending)) ?? null;
		} catch (error) {
			log.error('get_escalation_state_failed', { fn: 'getDoEscalationState', error });
			return null;
		}
	}

	/**
	 * Persist the escalation state to the Durable Object
	 * @param teamId - The team ID
	 * @param metadata - The escalation assignment metadata
	 */
	private async persistDoEscalationState(teamId: string, metadata: EscalationAssignmentMetadata): Promise<void> {
		await this.ctx.storage.put(DO_STORAGE_KEYS.escalationPending, {
			teamId,
			summary: metadata.updated_summary,
			reason: metadata.reason,
			confidence: metadata.confidence,
			escalatedAt: Date.now(),
		} satisfies DoEscalationState);
		await this.ctx.storage.put(DO_STORAGE_KEYS.nextEscalationCheck, Date.now() + ESCALATION_CHECK_INTERVAL_MS);
		await this.scheduleNextAlarm();
	}

	/**
	 * Clear the escalation state from the Durable Object
	 * @returns - The result of the clearing the escalation state.
	 */
	private async clearDoEscalationState(): Promise<void> {
		await this.ctx.storage.delete([DO_STORAGE_KEYS.escalationPending, DO_STORAGE_KEYS.nextEscalationCheck]);
		await this.scheduleNextAlarm();
	}

	/**
	 * Send a system message to the conversation
	 * @param convId - The conversation ID
	 * @param content - The content of the system message
	 * @returns - The result of the sending the system message.
	 */

	private async sendSystemMessage(convId: string, content: string): Promise<boolean> {
		content = stripEmDashes(content);
		try {
			// On a comment or story the message would be posted PUBLICLY under the
			// customer's post (the "agent joined" notice reached a customer and every
			// reader of the post). Nothing is saved or shown either: a system line in
			// the agents' thread that never reached the customer would read as sent.
			if (!isAutomatedMessageAllowed(await this.publicSurfaceKind(convId))) {
				log.info('system_message_skipped_on_public_surface', { fn: 'sendSystemMessage', status: 'skipped', convId });
				return false;
			}
			const messageId = getUuidV7();
			const messageKey = buildMessageKey({ messageId });
			const saved = await this.saveMessageToDo({
				messageKey,
				messageId,
				convId,
				content,
				sender_type: MESSAGE_SENDER_TYPE.SYSTEM,
				created_at: Date.now(),
				sender_id: null,
			});
			if (saved) {
				this.notifyNewMessage({
					message_id: messageId,
					conversationId: convId,
				});
				this.broadcastMessageToTeamAgents(convId, messageId, MESSAGE_SENDER_TYPE.SYSTEM);
				this.deliverToChannel(convId, content, 'automated');
			}
			return saved;
		} catch (error) {
			log.error('send_system_message_failed', { fn: 'sendSystemMessage', error });
			return false;
		}
	}

	/**
	 * Schedule the next alarm for the Durable Object
	 * @returns - The result of the scheduling the next alarm.
	 */
	private async scheduleNextAlarm(): Promise<void> {
		const now = Date.now();
		const candidates: number[] = [];

		const lastTypingAt = await this.ctx.storage.get<number>(DO_STORAGE_KEYS.lastTypingAt);
		const { followUp } = await this.getPostChatConfigCached();
		if (lastTypingAt) {
			candidates.push(lastTypingAt + IDLE_TIMEOUT_MS);

			if (followUp.enabled) {
				// Each rung of the ladder earns an alarm only while it is still
				// outstanding: the nudge until it has been sent or skipped, the
				// close only once a nudge actually went out.
				const followUpChecked = await this.ctx.storage.get<boolean>(DO_STORAGE_KEYS.followUpChecked);
				if (!followUpChecked) {
					candidates.push(lastTypingAt + followUp.nudgeAfterSeconds * 1000);
				}
				const nudgeSentAt = await this.ctx.storage.get<number>(DO_STORAGE_KEYS.followUpNudgeSentAt);
				if (nudgeSentAt) {
					candidates.push(nudgeSentAt + followUp.endAfterNudgeSeconds * 1000);
				}
			} else {
				// The CSAT window only earns an alarm while the check is still
				// outstanding; once it has run (asked, or nothing to rate) the
				// conversation is back to the single idle-timeout schedule.
				const csatChecked = await this.ctx.storage.get<boolean>(DO_STORAGE_KEYS.csatIdleChecked);
				if (!csatChecked) {
					candidates.push(lastTypingAt + this.csatIdlePromptMs());
				}
			}
		}

		const escalation = await this.getDoEscalationState();
		const nextEscalationCheck = await this.ctx.storage.get<number>(DO_STORAGE_KEYS.nextEscalationCheck);
		if (escalation && nextEscalationCheck) {
			candidates.push(nextEscalationCheck);
		}

		if (candidates.length === 0) {
			return;
		}

		const futureCandidates = candidates.filter((time) => time > now);
		const nextAlarmAt = futureCandidates.length > 0 ? Math.min(...futureCandidates) : now + 1000;
		await this.ctx.storage.setAlarm(nextAlarmAt);
	}

	/**
	 * The team's post-chat config (CSAT request + follow-up ladder), cached for
	 * a short window. Both the alarm and every alarm RESCHEDULE need it, and a
	 * reschedule happens on every message — a round trip each time would be one
	 * query per customer keystroke-burst for a value that changes when an owner
	 * edits a settings page.
	 *
	 * A conversation with no team resolved yet gets the ladder disabled, which
	 * is also what getPostChatConfig returns for an unreadable config: nothing
	 * auto-closes a chat we know nothing about.
	 */
	private async getPostChatConfigCached(): Promise<{ csat: CsatConfig; followUp: FollowUpConfig }> {
		const POST_CHAT_CACHE_TTL_MS = 5 * 60 * 1000;
		if (this.cachedPostChat && Date.now() - this.cachedPostChat.fetchedAt < POST_CHAT_CACHE_TTL_MS) {
			return { csat: this.cachedPostChat.csat, followUp: this.cachedPostChat.followUp };
		}
		const teamId = await this.getStoredTeamId();
		const config = await getPostChatConfig(this.supabase, teamId ?? '');
		// Only a real read is worth caching. A lookup made before the team is
		// resolved comes back disabled, and caching THAT would silence the ladder
		// for the first five minutes of every conversation.
		if (teamId) {
			this.cachedPostChat = { ...config, fetchedAt: Date.now() };
		}
		return config;
	}

	/**
	 * Re-arm the follow-up ladder because the customer is active again.
	 *
	 * Called wherever `lastTypingAt` advances, so a customer who answers the
	 * nudge — or simply starts typing again — is back in a live conversation:
	 * the pending close is dropped, and a LATER silence in the same chat earns
	 * its own nudge rather than being permanently spent.
	 *
	 * Deliberately does NOT clear `csatIdleChecked`: the rating is asked for at
	 * most once per conversation however many times the customer comes back.
	 */
	private async resetFollowUpLadder(): Promise<void> {
		await this.ctx.storage.delete([DO_STORAGE_KEYS.followUpChecked, DO_STORAGE_KEYS.followUpNudgeSentAt]);
	}

	/**
	 * STAGE 1 of the wind-down: "Do you have any further questions?"
	 *
	 * Sent to a conversation the AI is handling ALONE that has gone quiet for
	 * the team's configured window. A chat a human has touched — escalated,
	 * queued, claimed, timed out to a ticket, or with the AI switched off — is
	 * never nudged and never auto-closed: someone else owns the next reply.
	 *
	 * Skipped for a conversation that has already been asked to rate (the
	 * instant sign-off path, or the dashboard's Resolve flow): the customer has
	 * a question in front of them already, and stacking a second one on top of
	 * it reads as pestering.
	 *
	 * Marks the stage finished either way — sent or skipped — so it costs at
	 * most one pass per silence.
	 */
	private async maybeSendFollowUpNudge(followUp: FollowUpConfig): Promise<void> {
		if (await this.ctx.storage.get<boolean>(DO_STORAGE_KEYS.followUpChecked)) {
			return;
		}
		// A list of times or a held slot is on screen: the customer is mid-task,
		// and "Do you have any further questions?" under it reads as the bot
		// having moved on. Left unflagged so the nudge runs once the flow ends.
		if (await this.hasLiveBookingFlow()) {
			log.info('follow_up_nudge_deferred_booking_in_progress', { fn: 'maybeSendFollowUpNudge' });
			return;
		}
		// Same for the question about why they want a person: the nudge would
		// talk over a customer who is still typing their answer.
		if (await this.ctx.storage.get<AgentRequestAwaitingReason>(DO_STORAGE_KEYS.agentRequestAwaitingReason)) {
			log.info('follow_up_nudge_skipped_awaiting_agent_request_reason', { fn: 'maybeSendFollowUpNudge', status: 'skipped' });
			await this.ctx.storage.put(DO_STORAGE_KEYS.followUpChecked, true);
			return;
		}
		// The AI just asked what the complaint is; "Do you have any further
		// questions?" while the customer is still writing it would read as the
		// bot moving on. Skip this silence — the customer's reply clears the flag
		// and the next silence gets its own nudge.
		if (await this.ctx.storage.get<ComplaintAwaitingDetails>(DO_STORAGE_KEYS.complaintAwaitingDetails)) {
			log.info('follow_up_nudge_skipped_awaiting_complaint_details', { fn: 'maybeSendFollowUpNudge', status: 'skipped' });
			await this.ctx.storage.put(DO_STORAGE_KEYS.followUpChecked, true);
			return;
		}

		const convId = await this.getStoredConvId();
		if (!convId) {
			return;
		}

		try {
			// A failed read is transient — leave the flag unset so the next alarm
			// gets another chance rather than silently skipping the wind-down.
			const data = await getConversationCustodyState(this.supabase, convId);
			if (!data) {
				return;
			}

			if (!isAiOwnedEnding(data) || hasCsatBeenHandled(data)) {
				log.info('not_eligible_for_follow_up_nudge', {
					fn: 'maybeSendFollowUpNudge',
					convId,
					status: data.status,
					aiEnabled: data.ai_enabled,
					assignmentStatus: data.assignment_status,
					escalated: Boolean(data.escalated_at),
					csatAlreadyHandled: hasCsatBeenHandled(data),
				});
				await this.ctx.storage.put(DO_STORAGE_KEYS.followUpChecked, true);
				return;
			}

			// Nothing to follow up on without both sides present: a visitor who
			// opened the widget and never wrote gets no unsolicited message.
			if (!(await this.hasCustomerAssistantExchange(convId))) {
				log.info('no_exchange_to_follow_up_on', { fn: 'maybeSendFollowUpNudge', convId });
				await this.ctx.storage.put(DO_STORAGE_KEYS.followUpChecked, true);
				return;
			}

			const sent = await this.sendBotReply(convId, followUp.nudgeMessage.trim());
			if (!sent) {
				log.error('send_follow_up_nudge_failed', { fn: 'maybeSendFollowUpNudge', convId });
				return;
			}

			// Stamped AFTER the send: the close is timed from this value, and a
			// nudge nobody received must never start that clock.
			await this.ctx.storage.put({
				[DO_STORAGE_KEYS.followUpNudgeSentAt]: Date.now(),
				[DO_STORAGE_KEYS.followUpChecked]: true,
			});
			log.info('follow_up_nudge_sent', {
				fn: 'maybeSendFollowUpNudge',
				convId,
				endAfterNudgeSeconds: followUp.endAfterNudgeSeconds,
			});
		} catch (error) {
			log.error('follow_up_nudge_failed', { fn: 'maybeSendFollowUpNudge', convId, error });
		}
	}

	/**
	 * STAGE 2 of the wind-down: the nudge went unanswered, so the session ends.
	 *
	 * The post-chat CSAT check runs FIRST and decides how the ending looks:
	 *   - request sent → the conversation is left OPEN so the customer can
	 *     actually answer it. A rating closes it immediately
	 *     (handleCsatReplyIfPending); if none comes, the idle timeout does.
	 *   - no request → nothing is waiting on the customer, so the session is
	 *     closed here and now, which is what "end the chat" was asked for.
	 */
	private async endSessionAfterFollowUp(): Promise<void> {
		const convId = await this.getStoredConvId();

		// Custody can change in the seconds between the nudge and the close — an
		// agent can claim a waiting chat straight from the inbox. Re-check before
		// touching anything: handleIdleTimeout would close the visitor's sockets
		// on a conversation a human had just picked up.
		if (convId) {
			const data = await getConversationCustodyState(this.supabase, convId);
			if (!data || !isAiOwnedEnding(data)) {
				log.info('follow_up_close_abandoned_conversation_no_longer_ai_only', {
					fn: 'endSessionAfterFollowUp',
					convId,
					status: data?.status,
					assignmentStatus: data?.assignment_status,
				});
				await this.ctx.storage.delete(DO_STORAGE_KEYS.followUpNudgeSentAt);
				return;
			}
		}

		await this.maybeSendEndingQuestionnaire();
		const csatSent = await this.maybeSendIdleCsatPrompt();
		if (csatSent) {
			log.info('holding_session_open_for_csat_reply', { fn: 'endSessionAfterFollowUp', convId });
			return;
		}
		log.info('ending_session_after_unanswered_follow_up', { fn: 'endSessionAfterFollowUp', convId });
		await this.handleIdleTimeout();
	}

	/**
	 * The INSTANT post-chat CSAT: the customer ended the conversation, so the
	 * rating request goes out on this turn instead of minutes later, while they
	 * are still looking at the widget. Ending it means either a sign-off
	 * ("thank you", "bye") at any point, or a plain decline ("no", "that's
	 * it") in answer to the follow-up question — which is exactly the moment
	 * the follow-up question exists to create.
	 *
	 * Marks both post-chat stages finished, so the customer cannot then be
	 * nudged or asked to rate a second time.
	 *
	 * @param convId - The conversation ID.
	 * @param userMessage - The customer message that closed the conversation.
	 */
	private async maybeSendClosingCsatPrompt(convId: string, userMessage: string): Promise<void> {
		if (!isClosingRemark(userMessage) && !(isFollowUpDecline(userMessage) && (await this.isReplyToFollowUpQuestion(convId)))) {
			return;
		}
		// "No thanks, cancel that" mid-booking is a decline the booking flow
		// already answered, not a sign-off; asking for a rating on top of "I've
		// released that time" would read as the chat being ended on them.
		if (this.bookingClaimedTurn) {
			log.info('closing_csat_skipped_booking_turn', { fn: 'maybeSendClosingCsatPrompt', convId });
			return;
		}
		// The customer signed off: the questionnaire goes out now too, ahead of
		// the CSAT question, whether or not CSAT is switched on.
		await this.maybeSendEndingQuestionnaire();
		if (await this.ctx.storage.get<boolean>(DO_STORAGE_KEYS.csatIdleChecked)) {
			return;
		}

		try {
			const data = await getConversationCustodyState(this.supabase, convId);
			if (!data || !isAiOwnedEnding(data) || hasCsatBeenHandled(data)) {
				return;
			}

			const { csat } = await this.getPostChatConfigCached();
			if (!csat.enabled || csat.promptMessage.trim().length === 0) {
				return;
			}

			// The AI has to have actually answered something — a customer whose
			// first and only message is "thanks" has nothing to rate.
			if (!(await this.hasCustomerAssistantExchange(convId))) {
				return;
			}

			const sent = await this.sendBotReply(convId, buildCsatPromptMessage(csat));
			if (!sent) {
				log.error('send_closing_csat_prompt_failed', { fn: 'maybeSendClosingCsatPrompt', convId });
				return;
			}

			const requestedAt = new Date().toISOString();
			const { error: updateError } = await this.supabase
				.from('conversations')
				.update({ csat_requested_at: requestedAt, updated_at: requestedAt })
				.eq('id', convId)
				// Never overwrite a request the Resolve flow slipped in first.
				.is('csat_requested_at', null);
			if (updateError) {
				log.error('stamp_closing_csat_requested_at_failed', { fn: 'maybeSendClosingCsatPrompt', convId, error: updateError });
				return;
			}

			// The rating request is out: no idle prompt, and no nudge on top of it.
			await this.ctx.storage.put({
				[DO_STORAGE_KEYS.csatIdleChecked]: true,
				[DO_STORAGE_KEYS.followUpChecked]: true,
			});
			log.info('csat_request_sent_on_closing_remark', { fn: 'maybeSendClosingCsatPrompt', convId });
		} catch (error) {
			log.error('closing_csat_check_failed', { fn: 'maybeSendClosingCsatPrompt', convId, error });
		}
	}

	/**
	 * True when the message right before the customer's latest one is a question
	 * asking whether they need anything else — i.e. the customer is answering
	 * "Do you have any further questions?" / "Is there anything else I can help
	 * you with?".
	 *
	 * Three senders ask it: the configured follow-up nudge (a BOT message, matched
	 * on its exact text because the typing frame that precedes the answer has
	 * already cleared followUpNudgeSentAt), the worker's own ticket notice (a
	 * SYSTEM message that ends on the question), and the AI closing an answer
	 * with it. Matching only the nudge left the other two blind, so "thats it."
	 * after the ticket notice was read as a fresh request instead of a goodbye.
	 * @param convId - The conversation ID.
	 */
	private async isReplyToFollowUpQuestion(convId: string): Promise<boolean> {
		const messages = await this.getMergedRecentMessages(convId);
		let lastUserIndex = -1;
		for (let i = messages.length - 1; i >= 0; i--) {
			if (messages[i].sender_type === MESSAGE_SENDER_TYPE.USER) {
				lastUserIndex = i;
				break;
			}
		}
		for (let i = lastUserIndex - 1; i >= 0; i--) {
			const content = typeof messages[i].content === 'string' ? messages[i].content.trim() : '';
			if (!content) continue;
			const sender = messages[i].sender_type;
			if (sender !== MESSAGE_SENDER_TYPE.BOT && sender !== MESSAGE_SENDER_TYPE.SYSTEM) {
				return false;
			}
			if (endsWithFollowUpQuestion(content)) {
				return true;
			}
			const { followUp } = await this.getPostChatConfigCached();
			return followUp.enabled && sender === MESSAGE_SENDER_TYPE.BOT && content === followUp.nudgeMessage.trim();
		}
		return false;
	}

	/**
	 * True when the conversation holds at least one customer message AND one
	 * assistant message — the bar for "there is something here to follow up on
	 * or to rate", shared by all three post-chat paths.
	 * @param convId - The conversation ID.
	 */
	private async hasCustomerAssistantExchange(convId: string): Promise<boolean> {
		const messages = await this.getMergedRecentMessages(convId);
		const real = messages.filter((message) => typeof message.content === 'string' && message.content.trim() !== '');
		return (
			real.some((message) => message.sender_type === MESSAGE_SENDER_TYPE.USER) &&
			real.some((message) => message.sender_type === MESSAGE_SENDER_TYPE.BOT)
		);
	}

	/**
	 * The "conversation ended" questionnaire for a chat the AI handled ALONE —
	 * the counterpart of the dashboard's Resolve, which sends it for chats an
	 * agent closes. Called at the same moments as the post-chat CSAT (sign-off,
	 * idle, unanswered follow-up) and always BEFORE it, so CSAT stays the last
	 * message and the customer's next reply is still read as the rating.
	 *
	 * The dashboard decides (automation on, both questionnaire switches on,
	 * questionnaire published, private chat, once per conversation) and writes
	 * the message; this only checks that the ending is the AI's to own and that
	 * there was a real exchange, delivers the message, and reports back.
	 *
	 * Runs at most once per conversation (questionnaireEndingChecked), and never
	 * throws — a questionnaire must never get in the way of the ending.
	 */
	private async maybeSendEndingQuestionnaire(): Promise<void> {
		if (await this.ctx.storage.get<boolean>(DO_STORAGE_KEYS.questionnaireEndingChecked)) {
			return;
		}

		const convId = await this.getStoredConvId();
		const teamId = await this.getStoredTeamId();
		if (!convId || !teamId) {
			return;
		}

		try {
			const data = await getConversationCustodyState(this.supabase, convId);
			// A failed read is transient: leave the flag unset for the next moment.
			if (!data) {
				return;
			}
			// Human-held chats get theirs from the dashboard's Resolve.
			if (!isAiOwnedEnding(data)) {
				await this.ctx.storage.put(DO_STORAGE_KEYS.questionnaireEndingChecked, true);
				return;
			}
			// Nothing to ask about if the AI never answered anything.
			if (!(await this.hasCustomerAssistantExchange(convId))) {
				await this.ctx.storage.put(DO_STORAGE_KEYS.questionnaireEndingChecked, true);
				return;
			}

			// Decided from here on, whatever happens: a retry on a later alarm would
			// post the link after the CSAT question.
			await this.ctx.storage.put(DO_STORAGE_KEYS.questionnaireEndingChecked, true);

			const prepared = await prepareConversationEndedQuestionnaire(this.env, { teamId, conversationId: convId });
			if (!prepared.ok) {
				log.info('ending_questionnaire_skipped', {
					fn: 'maybeSendEndingQuestionnaire',
					convId,
					teamId,
					status: 'skipped',
					reason: prepared.skipped,
				});
				return;
			}

			const sent = await this.sendBotReply(convId, prepared.message);
			await settleConversationEndedQuestionnaire(this.env, {
				teamId,
				invitationId: prepared.invitationId,
				delivered: sent,
				error: sent ? null : 'The chat service could not save the message.',
			});
			if (!sent) {
				log.error('send_ending_questionnaire_failed', { fn: 'maybeSendEndingQuestionnaire', convId, status: 'error' });
				return;
			}
			log.info('ending_questionnaire_sent', { fn: 'maybeSendEndingQuestionnaire', convId, status: 'success' });
		} catch (error) {
			log.error('ending_questionnaire_failed', { fn: 'maybeSendEndingQuestionnaire', convId, status: 'error', error });
		}
	}

	/** Silence before the post-chat CSAT check runs. Env override in seconds. */
	private csatIdlePromptMs(): number {
		const configured = Number(this.env.CSAT_IDLE_PROMPT_SECONDS);
		return Number.isFinite(configured) && configured > 0 ? configured * 1000 : CSAT_IDLE_PROMPT_MS;
	}

	/**
	 * Post-chat CSAT for a conversation the AI handled ALONE.
	 *
	 * A self-served chat has no resolve event — the customer simply stops
	 * replying — so nothing would ever ask them to rate it (the dashboard's
	 * Resolve button is the only other sender, and nobody opens a conversation
	 * that never needed a human). This closes that gap: when the chat winds
	 * down, every unescalated conversation with a real exchange gets the
	 * request. There is deliberately no "did it end well?" filter — CSAT is a
	 * KPI the business reports on, and only asking the customers who look
	 * happy would make the score meaningless.
	 *
	 * Runs at most once per conversation (DO_STORAGE_KEYS.csatIdleChecked, on
	 * top of the row-level hasCsatBeenHandled guard shared with the dashboard).
	 * The conversation is left OPEN so the customer can answer; whether they do
	 * or not, the 15-minute idle timeout resolves it (handleIdleTimeout), and a
	 * rating that arrives first closes it early (handleCsatReplyIfPending).
	 *
	 * @returns Whether a rating request actually went out — endSessionAfterFollowUp
	 *   holds the session open for one, and closes immediately when there is none.
	 */
	private async maybeSendIdleCsatPrompt(): Promise<boolean> {
		if (await this.ctx.storage.get<boolean>(DO_STORAGE_KEYS.csatIdleChecked)) {
			return false;
		}

		const convId = await this.getStoredConvId();
		const teamId = await this.getStoredTeamId();
		if (!convId || !teamId) {
			return false;
		}

		try {
			// A failed read is transient — leave the flag unset so the next alarm
			// (the idle timeout) gets one more chance before the conversation closes.
			const data = await getConversationCustodyState(this.supabase, convId);
			if (!data) {
				return false;
			}

			// Only ever fires for a chat whose ending the AI owns: one that stayed
			// with the AI, or whose handover fell back to a ticket and came back to
			// it. Anything a human holds — queued, claimed, or with the AI switched
			// off — belongs to the dashboard's Resolve flow, which owns CSAT for
			// those. Same for a conversation that is no longer open.
			if (!isAiOwnedEnding(data) || hasCsatBeenHandled(data)) {
				log.info('not_eligible_for_idle_csat', {
					fn: 'maybeSendIdleCsatPrompt',
					convId,
					status: data.status,
					aiEnabled: data.ai_enabled,
					assignmentStatus: data.assignment_status,
					escalated: Boolean(data.escalated_at),
					alreadyHandled: hasCsatBeenHandled(data),
				});
				await this.ctx.storage.put(DO_STORAGE_KEYS.csatIdleChecked, true);
				return false;
			}

			const { csat } = await this.getPostChatConfigCached();
			if (!csat.enabled || csat.promptMessage.trim().length === 0) {
				log.info('csat_disabled_for_team', { fn: 'maybeSendIdleCsatPrompt', teamId });
				await this.ctx.storage.put(DO_STORAGE_KEYS.csatIdleChecked, true);
				return false;
			}

			// A visitor who opened the widget and never got an answer has
			// nothing to rate.
			if (!(await this.hasCustomerAssistantExchange(convId))) {
				log.info('no_customer_assistant_exchange_to_rate', { fn: 'maybeSendIdleCsatPrompt', convId });
				await this.ctx.storage.put(DO_STORAGE_KEYS.csatIdleChecked, true);
				return false;
			}

			// Chat has no rating buttons, so the 1–5 scale ships inside the message
			// in the business's chosen style — the reply parses back either way.
			const sent = await this.sendBotReply(convId, buildCsatPromptMessage(csat));
			if (!sent) {
				log.error('send_csat_prompt_failed', { fn: 'maybeSendIdleCsatPrompt', convId });
				return false;
			}
			// Sent: this conversation is never asked again.
			await this.ctx.storage.put(DO_STORAGE_KEYS.csatIdleChecked, true);

			// Stamp AFTER the send: csat_requested_at (with csat_rating still NULL)
			// is what makes the next customer message a rating instead of a
			// question, so it must never be set for a request nobody received.
			const requestedAt = new Date().toISOString();
			const { error: updateError } = await this.supabase
				.from('conversations')
				.update({
					csat_requested_at: requestedAt,
					updated_at: requestedAt,
				})
				.eq('id', convId)
				// Never overwrite a request the Resolve flow slipped in first.
				.is('csat_requested_at', null);

			if (updateError) {
				log.error('stamp_csat_requested_at_failed', { fn: 'maybeSendIdleCsatPrompt', convId, error: updateError });
				return false;
			}

			log.info('csat_request_sent_to_idle_ai_conversation', { fn: 'maybeSendIdleCsatPrompt', convId });
			return true;
		} catch (error) {
			log.error('idle_csat_check_failed', { fn: 'maybeSendIdleCsatPrompt', convId, error });
			return false;
		}
	}

	/**
	 * Handle the idle timeout for the Durable Object: flush the conversation to
	 * Supabase, close the sockets, and settle who owns the ending.
	 *
	 * Any assigned agent is released either way (freeing their capacity and
	 * letting queued escalations retry). What happens to the status depends on
	 * who was handling the chat:
	 *
	 *   AI-only  → RESOLVED. Nobody is coming to close it: the customer served
	 *              themselves and left, the CSAT request (if any) went out at the
	 *              3-minute mark, and waiting longer only ages an inbox row.
	 *              Resolving is FINAL — a later customer message opens a new
	 *              conversation rather than reopening this one — with the single
	 *              exception of a rating answering a still-pending CSAT request.
	 *   Human-   → LEFT OPEN. Closing someone else's conversation behind their
	 *   touched    back is not this alarm's call; an agent resolves it by hand,
	 *              or the 7-day cleanup cron does (src/index.ts).
	 *
	 * @returns - The void.
	 */
	private async handleIdleTimeout(): Promise<void> {
		const convId = await this.getStoredConvId();
		if (!convId) {
			log.warn('conversation_id_is_not_set', { fn: 'handleIdleTimeout' });
			return;
		}
		// Read custody BEFORE the release below nulls assigned_agent_id — after it,
		// an agent-handled conversation would read as AI-only. A failed read gives
		// null, which lands on the do-nothing branch: leaving a conversation open is
		// the recoverable mistake, resolving one that a human still owns is not.
		const custody = await getConversationCustodyState(this.supabase, convId);
		const aiOnly = custody !== null && isAiOwnedEnding(custody);

		const teamId = await this.getStoredTeamId();
		if (teamId) {
			this.ctx.waitUntil(
				cancelDispatcherQueue(this.env, { teamId, conversationId: convId })
					.then(async () => {
						// Release BEFORE resolving: the release derives the previous
						// agent from conversations.assigned_agent_id, and the DO-load
						// decrement + dispatcher retry ping depend on it.
						const released = await releaseConversationFromAgent(this.env, { conversationId: convId, teamId });
						if (!released.ok) {
							log.warn('release_agent_on_idle_failed', { fn: 'handleIdleTimeout', convId, error: released.error });
						}
						if (!released.ok || !released.previousAgentId) {
							// Release only normalizes assignment_status when an agent was
							// assigned; unassigned-but-QUEUED conversations still need the
							// reset (and so does a failed release). Guarded on 'queued'
							// inside the helper: 'timeout' is not a stuck state but the
							// recorded end of a handover that fell back to a ticket, and
							// blanking it to 'none' dropped the conversation out of the
							// Unassigned tab into AI Handled.
							await resetQueuedAssignmentStatus(this.supabase, convId);
						}
					})
					.catch((error) => {
						log.error('idle_handoff_failed', { fn: 'handleIdleTimeout', convId, error });
					}),
			);
		}

		// Deliberately outside the teamId branch above: closing the conversation is
		// the whole point of this alarm and needs no team context. An AI-only chat
		// has no agent to release, so nothing above it can affect the outcome.
		if (aiOnly) {
			const resolved = await resolveIdleConversation(this.supabase, convId);
			log.info('ai_only_conversation_resolved_on_idle', { fn: 'handleIdleTimeout', convId, resolved });
			// Before the flush and closeAllConnections below — the frame has to go
			// out while the visitor's socket is still open. Only on a real resolve:
			// a conversation the guard skipped is still live somewhere.
			if (resolved) {
				this.notifyConversationResolved(convId, 'idle_timeout');
			}
		} else {
			log.info('left_open_for_its_human_owner', { fn: 'handleIdleTimeout', convId, custodyStatus: custody?.status ?? 'unknown' });
		}

		log.info('flushing_do_messages_supabase_closing_connections', { fn: 'handleIdleTimeout', convId });
		const result = await flushDoMessagesToSupabase(this.ctx.storage, this.supabase, convId);
		await this.flushConversationMemoryToSupabase(convId);
		log.info('idle_flush_complete', { fn: 'handleIdleTimeout', convId, ...result });
		this.closeAllConnections();
		await this.ctx.storage.delete([
			DO_STORAGE_KEYS.lastTypingAt,
			DO_STORAGE_KEYS.followUpChecked,
			DO_STORAGE_KEYS.followUpNudgeSentAt,
			DO_STORAGE_KEYS.complaintAwaitingDetails,
			DO_STORAGE_KEYS.agentRequestAwaitingReason,
		]);
	}

	/**
	 * Handle the escalation check for the Durable Object when enqueue previously failed.
	 * @returns - The result of the escalation check.
	 */
	private async handleEscalationCheck(): Promise<void> {
		const escalation = await this.getDoEscalationState();
		const convId = await this.getStoredConvId();
		if (!escalation || !convId) {
			return;
		}

		const assignment = await getConversationAssignmentState(this.supabase, convId);
		if (assignment.status === 'assigned') {
			await this.clearDoEscalationState();
			await this.notifyAgentAssignedToCustomer(convId, assignment.agentId);
			this.ctx.waitUntil(cancelDispatcherQueue(this.env, { teamId: escalation.teamId, conversationId: convId }));
			return;
		}

		log.info('escalation_alarm_retrying_enqueue', { convId });
		const memory = await this.getConversationMemory(convId);
		// A failed retry re-arms itself: executeEscalationHandoff restores the
		// pending-escalation state and the next check alarm on every failure.
		await this.executeEscalationHandoff(convId, escalation.teamId, {
			updated_summary: memory.summary.trim() || escalation.summary,
			reason: escalation.reason,
			confidence: escalation.confidence,
		});
	}

	/**
	 * Close all connections for the Durable Object
	 * @returns - The result of the closing all connections.
	 */
	private closeAllConnections(): void {
		for (const ws of this.ctx.getWebSockets()) {
			try {
				ws.close(1000, 'idle timeout');
			} catch {
				// Connection may already be closed.
			}
		}
	}

	/**
	 * Get the merged recent messages from the Durable Object and Supabase
	 * @param convId - The conversation ID
	 * @returns - The merged recent messages
	 */
	private async getMergedRecentMessages(convId: string): Promise<MessageRecord[]> {
		const doMessages = await getRecentMessagesFromDO(this.ctx.storage, convId);
		if (doMessages.length > 0) {
			log.info('do_messages_loaded', { fn: 'getMergedRecentMessages', length: doMessages.length });
			return doMessages;
		}

		const supabaseMessages: MessageRecord[] = await getRecentConversationMessages(this.supabase, convId);
		log.info('supabase_messages', { fn: 'getMergedRecentMessages', length: supabaseMessages.length });
		return supabaseMessages;
	}

	/**
	 * Get the conversation memory: in-memory cache → DO storage → Supabase.
	 * @param convId - The conversation ID
	 * @returns - The conversation memory
	 */
	private async getConversationMemory(convId: string): Promise<ConversationMemory> {
		if (this.cachedConversationMemory) {
			return this.cachedConversationMemory;
		}

		log.info('cache_miss_loading_do_storage_or_supabase', { fn: 'getConversationMemory', convId });
		const stored = await this.ctx.storage.get<ConversationMemory>(DO_STORAGE_KEYS.conversationMemory);
		if (stored) {
			const dirty = (await this.ctx.storage.get<boolean>(DO_STORAGE_KEYS.conversationMemoryDirty)) ?? false;
			this.cachedConversationMemory = stored;
			this.conversationMemoryDirty = dirty;
			return stored;
		}

		const fromSupabase = await getConversationMemoryFromSupabase(this.supabase, convId);
		const memory: ConversationMemory = fromSupabase
			? {
					summary: fromSupabase.summary,
					lastUpdatedAt: new Date(fromSupabase.updated_at).getTime(),
					messageCount: fromSupabase.message_count,
					createdAt: fromSupabase.created_at,
				}
			: { summary: '', lastUpdatedAt: 0, messageCount: 0 };

		await this.cacheConversationMemory(memory, false);
		return memory;
	}

	/**
	 * Persist conversation memory to in-memory and DO storage.
	 * @param memory - The conversation memory
	 * @param dirty - Whether the memory has unsynced changes
	 */
	private async cacheConversationMemory(memory: ConversationMemory, dirty: boolean): Promise<void> {
		this.cachedConversationMemory = memory;
		this.conversationMemoryDirty = dirty;
		await this.ctx.storage.put(DO_STORAGE_KEYS.conversationMemory, memory);
		await this.ctx.storage.put(DO_STORAGE_KEYS.conversationMemoryDirty, dirty);
	}

	/**
	 * Save the conversation memory to the Durable Object (deferred Supabase flush).
	 * @param memory - The conversation memory
	 */
	private async saveConversationMemory(memory: ConversationMemory): Promise<void> {
		try {
			await this.cacheConversationMemory(memory, true);
		} catch (error) {
			log.error('save_conversation_memory_failed', { fn: 'saveConversationMemory', error });
			throw new Error('Failed to save conversation memory');
		}
	}

	/**
	 * Flush dirty conversation memory to Supabase during idle timeout or shutdown.
	 * @param convId - The conversation ID
	 */
	private async flushConversationMemoryToSupabase(convId: string): Promise<void> {
		let dirty = this.conversationMemoryDirty;
		if (!dirty) {
			dirty = (await this.ctx.storage.get<boolean>(DO_STORAGE_KEYS.conversationMemoryDirty)) ?? false;
		}
		if (!dirty) {
			log.info('skipping_flush_not_dirty', { fn: 'flushConversationMemoryToSupabase', convId });
			return;
		}

		const memory = this.cachedConversationMemory ?? (await this.ctx.storage.get<ConversationMemory>(DO_STORAGE_KEYS.conversationMemory));
		if (!memory) {
			return;
		}

		log.info('flushing_conversation_memory_to_supabase', { fn: 'flushConversationMemoryToSupabase', convId });
		const success = await upsertConversationMemoryToSupabase(this.supabase, convId, memory);
		if (success) {
			this.conversationMemoryDirty = false;
			await this.ctx.storage.put(DO_STORAGE_KEYS.conversationMemoryDirty, false);
		}
	}

	/**
	 * Bump the conversation message count
	 * @param current - The current conversation memory
	 * @returns - The result of the bumping the conversation message count.
	 */
	private async bumpConversationMessageCount(current: ConversationMemory): Promise<void> {
		try {
			await this.saveConversationMemory({
				...withFirstIngestionTimestamp(current),
				messageCount: current.messageCount + 1,
				lastUpdatedAt: Date.now(),
			});
		} catch (error) {
			log.error('bump_conversation_message_count_failed', { fn: 'bumpConversationMessageCount', error });
			throw new Error('Failed to bump conversation message count');
		}
	}

	/**
	 * Monthly AI credit gate, ORG-scoped (the ai_credits_per_month limit
	 * belongs to the org's plan, so all teams of an org share one allowance).
	 *
	 * Enforcement is a zero-Postgres hot path: the org-usage TeamMetadataDO
	 * instance checks-and-increments its in-memory counter atomically. The DO
	 * seeds that counter from the credit_usage ledger (cold start / month
	 * rollover) and re-syncs against it every few minutes, so dashboard-runtime
	 * replies join the org-wide count without a per-message DB read.
	 * Falls back to the legacy team-keyed instance when the org id cannot be
	 * resolved, so counting never silently disappears.
	 * @param teamId - The team ID.
	 * @returns - Whether the AI may respond.
	 */
	private async incrementAiMessageCount(teamId: string): Promise<boolean> {
		log.info('checking_monthly_ai_credit_allowance_for_team', { fn: 'incrementAiMessageCount', teamId });
		const teamConfig = await getTeamConfigFromMetadataDO(this.env, teamId);
		const orgId = teamConfig?.org_id ?? null;
		if (!orgId) {
			log.warn('org_id_unresolved_falling_back_team_scoped_counter', { fn: 'incrementAiMessageCount', teamId });
		}
		const usageDOName = usageCounterName(orgId, teamId);
		const teamMetadataDOId = this.env.TEAM_METADATA?.idFromName(usageDOName);
		const teamMetadataDOStub = this.env.TEAM_METADATA?.get(teamMetadataDOId!);
		if (!teamMetadataDOStub) {
			log.warn('team_metadata_durable_object_not_found', { fn: 'incrementAiMessageCount', usageDOName });
			return false;
		}
		try {
			const aiMsgCountUrl = new URL(`https://metadata.internal/increment-ai-msg-count?team_id=${teamId}`);
			// Hand the counter the allowance and org we just resolved, rather than
			// letting it re-derive them from its own cache. This instance is keyed
			// by ORG, so it never receives the /set-metadata refresh that keeps the
			// team-keyed instance current, and its team-config cache is memory-only
			// and never invalidated — a warm instance would otherwise keep serving
			// a plan config from before the last plan change for as long as it
			// stays alive. `teamConfig` above is re-read from the DB on every call.
			const planLimit = teamConfig?.permissions?.[PlanLimitCodes.AI_CREDITS_PER_MONTH]?.plan_limit ?? null;
			if (planLimit) {
				aiMsgCountUrl.searchParams.set('limit', planLimit);
			}
			if (orgId) {
				aiMsgCountUrl.searchParams.set('org_id', orgId);
			}
			const aiMessageCount = await teamMetadataDOStub.fetch(new Request(aiMsgCountUrl.toString(), { method: 'POST' }));
			if (!aiMessageCount.ok) {
				log.warn('monthly_ai_credit_limit_reached_or_check_failed', {
					fn: 'incrementAiMessageCount',
					usageDOName,
					body: await aiMessageCount.text(),
				});
				return false;
			}
			log.info('within_monthly_ai_credit_allowance', { fn: 'incrementAiMessageCount', usageDOName });
			return true;
		} catch (error) {
			log.error('monthly_ai_credit_allowance_check_failed', { fn: 'incrementAiMessageCount', usageDOName, error });
			return false;
		}
	}

	/**
	 * Save a message to the Durable Object
	 * @param messageKey - The message key.
	 * @param messageId - The message ID.
	 * @param convId - The conversation ID.
	 * @param content - The content of the message.
	 * @param sender_type - The sender type.
	 * @param created_at - The created at timestamp.
	 * @param sender_id - The sender ID.
	 * @returns - The result of the saving the message to the Durable Object.
	 */
	private async saveMessageToDo({
		messageKey,
		messageId,
		convId,
		content,
		sender_type,
		created_at,
		sender_id,
		booking,
	}: {
		messageKey: string;
		messageId: string;
		convId: string;
		content: string;
		sender_type: MessageSenderType;
		created_at: number;
		sender_id: string | null;
		/** Set on the few bot messages that belong to a booking flow (messages.booking_kind / appointment_id). */
		booking?: { kind: string; appointmentId?: string | null; metadata?: Record<string, unknown> };
	}): Promise<boolean> {
		try {
			const message: StoredDoMessage = {
				id: messageId,
				conversation_id: convId, // Always create conversation id in the Durable Object
				content: content,
				sender_type: sender_type,
				created_at: created_at,
				sender_id: sender_id,
				...(booking
					? { booking_kind: booking.kind, appointment_id: booking.appointmentId ?? null, ...(booking.metadata ? { metadata: booking.metadata } : {}) }
					: {}),
			};
			await this.ctx.storage.put(messageKey, JSON.stringify(message));
			// Single choke point for every message the worker itself writes (AI
			// answers, greetings, canned replies) — logged with the same shape as an
			// inbound `message_received` so both sides of a turn are one query.
			log.info('message_saved', {
				fn: 'saveMessageToDo',
				convId,
				messageId,
				sender: sender_type,
				contentLength: content?.length ?? 0,
				content: preview(content),
			});
			this.ctx.waitUntil(
				writeThroughDoMessageToSupabase(this.supabase, message).catch((error) => {
					log.error('write_through_to_supabase_failed', { fn: 'saveMessageToDo', messageKey, error });
				}),
			);
			return true;
		} catch (error) {
			log.error('save_message_to_durable_object_failed', { fn: 'saveMessageToDo', messageKey, error });
			return false;
		}
	}

	private async resolveMessageCursor(startAfter: string): Promise<Date | null> {
		const asDate = new Date(startAfter);
		if (!Number.isNaN(asDate.getTime())) {
			return asDate;
		}

		const stored = await this.ctx.storage.get(buildMessageKey({ messageId: startAfter }));
		if (!stored) {
			return null;
		}

		try {
			const message = JSON.parse(stored as string) as { created_at: number | string };
			return new Date(message.created_at);
		} catch {
			return null;
		}
	}

	/**
	 * Get the messages for the conversation
	 * @param convId - The conversation ID.
	 * @returns - The messages for the conversation.
	 */
	private async getMessagesForConversationForAgent({
		convId,
		teamId,
		limit = 100,
		startAfter = null,
	}: FetchMessagesArgs): Promise<DoMessageWithAttachments[]> {
		try {
			let combinedMessages: DoMessageWithAttachments[] = [];
			let remainingLimit = limit;

			const cursor = startAfter ? await this.resolveMessageCursor(startAfter) : null;

			const doMessages = await getConversationMessagesFromDOStorage(this.ctx.storage, convId, this.env, remainingLimit, cursor);

			combinedMessages = [...doMessages];
			remainingLimit -= doMessages.length;

			if (remainingLimit > 0) {
				const supabaseCursor = combinedMessages.length > 0 ? new Date(combinedMessages[combinedMessages.length - 1].created_at) : cursor;

				const supabaseResult = await getConversationMessages({
					conversationId: convId,
					limit: remainingLimit,
					startAfter: supabaseCursor,
					env: this.env,
					teamId,
				});

				if (supabaseResult?.messages) {
					combinedMessages = [...combinedMessages, ...supabaseResult.messages];
				}
			}

			return combinedMessages;
		} catch (error) {
			log.error('get_messages_for_conversation_failed', { error });
			return [];
		}
	}
}
