import { Context, Next } from 'hono';
import { extractSessionToken, verifySessionToken } from './tokens';
import { isDashboardHostname, isRequestOriginAllowed, requestHostname } from './allowed-domains';
import { getDefaultWidgetConfig } from '../routes/widget-config';
import { createConversationToken, generateVisitorId } from './tokens';
import { getConversationMessagesWithDoFallback } from './conversations';
import { createSupabaseClient, getConversationById, getAgentDisplayName } from './supabase';
import { isCsatPending } from './csat';
import { createLogger } from './logger';

const log = createLogger('widget_middleware');

const configPath = '/widget/config';

/**
 * Conversation statuses the widget may pick back up on a page load.
 *
 * 'open' covers everything still in play, including a chat a human is handling
 * that the idle alarm deliberately left open. 'resolved' does not: the chat is
 * finished, so restoring the transcript would invite a reply into a conversation
 * the team has closed and already counted. 'snoozed' is only here for rows left
 * in that state before the worker stopped writing it — nothing produces it now,
 * and a customer reply still reopens one.
 */
const RESUMABLE_CONVERSATION_STATUSES = ['open', 'snoozed'];
export function widgetMiddleware() {
	return async (c: Context, next: Next) => {
		const token = extractSessionToken(c.req);
		const pathname = c.req.path;
		const widgetToken = c.req.query('widget_token');
		if (typeof widgetToken !== 'string' || widgetToken.trim() === '') {
			log.info('invalid_token', { widgetToken });
			return c.json({ error: 'Invalid token' }, 422);
		}
		const widgetConfig = await getDefaultWidgetConfig(c.env as Env, widgetToken, '');
		if (!widgetConfig.is_widget_enabled) {
			log.info('widget_is_disabled', { widgetToken });
			return c.json({ error: 'Widget disabled; Please contact support' }, 403);
		}

		// Allowed domains (chatbot_scripts.allowed_domains, AI Agent → Deployment).
		// Empty list = unrestricted. This is the choke point for the whole widget:
		// every /widget/* route runs through here, and a chat WebSocket needs the
		// session token minted below, so a blocked origin can never open one.
		const originHostname = requestHostname({
			origin: c.req.header('Origin') ?? null,
			referer: c.req.header('Referer') ?? null,
		});
		if (
			!isRequestOriginAllowed(originHostname, widgetConfig.allowed_domains) &&
			!isDashboardHostname(originHostname, (c.env as Env).APP_BASE_URL)
		) {
			log.info('origin_not_in_allowed_domains', {
				widgetToken,
				origin: originHostname ?? 'unknown',
			});
			return c.json({ error: 'This domain is not allowed to use this widget' }, 403);
		}
		const verifiedToken = await verifySessionToken(token ?? '', c.env.WIDGET_SESSION_SECRET as string);
		if (verifiedToken) {
			if (pathname === configPath) {
				const conversationId = verifiedToken.conversation_id;
				const supabase = createSupabaseClient(c.env as Env);
				const conversation = conversationId ? await getConversationById(supabase, conversationId) : null;

				// A finished conversation is not something to reopen on a page load:
				// the visitor would be dropped back into a closed transcript that can
				// no longer take their messages — 'resolved' is terminal, so the
				// worker would reroute anything they typed into a new conversation
				// anyway (utils/conversation-lifecycle.ts). Start them a fresh one
				// here instead, so the widget is in the right conversation from the
				// first keystroke rather than after it.
				//
				// Two carve-outs. A resolved chat still awaiting its CSAT reply stays
				// loadable — the customer was just asked to rate it, and the capture
				// path (ChatRoom.handleCsatReplyIfPending) only works while they are
				// still in that conversation; isCsatPending bounds that to the reply
				// window, so an old request cannot keep a closed chat loadable
				// forever. And a row we could not read at all (deleted, or a
				// transient Supabase failure — getConversationById returns null for
				// both) is left alone: losing someone's live chat to a blip is worse
				// than resuming a stale one.
				const isFinished =
					conversation !== null && !RESUMABLE_CONVERSATION_STATUSES.includes(conversation.status) && !isCsatPending(conversation);

				if (isFinished) {
					log.info('stored_conversation_is_finished_starting_new_one', {
						conversationId,
						status: conversation.status,
					});
					// Same person, new thread: the visitor id is carried over so the
					// business still sees one returning visitor, only the conversation
					// starts over.
					const newSession = await createConversationToken({
						env: c.env as Env,
						config: widgetConfig,
						widgetToken: widgetToken,
						visitorId: verifiedToken.visitor_id,
						userAgent: c.req.header('User-Agent') ?? null,
						country: c.req.header('CF-IPCountry') ?? null,
					});
					return c.json(
						{
							ok: true,
							session_token: newSession.sessionToken,
							messages: [],
							...widgetConfig,
							last_message_created_at: null,
							conversation_id: newSession.conversationId,
							visitor_id: verifiedToken.visitor_id,
							assigned_agent_id: null,
							assigned_agent_name: null,
						},
						200,
					);
				}

				const limit = 100;
				const startAfter = null;
				const { messages, lastMessage } = conversationId
					? await getConversationMessagesWithDoFallback({
							conversationId,
							limit,
							startAfter,
							env: c.env as Env,
							teamId: verifiedToken.team_id,
						})
					: { messages: [], lastMessage: null };

				// Surface the assigned human agent (if any) so the widget can check
				// that agent's presence and label their messages by name.
				const assignedAgentId: string | null = conversation?.assigned_agent_id ?? null;
				let assignedAgentName: string | null = null;
				if (assignedAgentId) {
					assignedAgentName = await getAgentDisplayName(supabase, assignedAgentId);
				}

				return c.json(
					{
						ok: true,
						session_token: token ?? '',
						messages: messages,
						last_message_created_at: lastMessage?.created_at ?? null,
						...widgetConfig,
						conversation_id: conversationId,
						visitor_id: verifiedToken.visitor_id,
						assigned_agent_id: assignedAgentId,
						assigned_agent_name: assignedAgentName,
					},
					200,
				);
			}
		} else {
			if (!(pathname === configPath)) {
				log.error('unauthorized', { pathname });
				return c.json({ error: 'Unauthorized' }, 401);
			}
			log.info('creating_new_session_token', { widgetToken });
			// Create a new conversation token for the user as well as a new
			// conversation in the database.
			const visitorId = generateVisitorId();
			const newSession = await createConversationToken({
				env: c.env as Env,
				config: widgetConfig,
				widgetToken: widgetToken,
				visitorId: visitorId,
				userAgent: c.req.header('User-Agent') ?? null,
				country: c.req.header('CF-IPCountry') ?? null,
			});
			return c.json(
				{
					ok: true,
					session_token: newSession.sessionToken,
					messages: [],
					...widgetConfig,
					last_message_created_at: null,
					// The row exists by now — createConversationToken inserts it and
					// signs its id into the token. Reporting '' here left a first-time
					// visitor with no conversation to post to (the widget takes the id
					// from this field alone), so their first message failed with "Chat
					// session not ready" until a reload picked up the token branch.
					conversation_id: newSession.conversationId,
					visitor_id: visitorId,
				},
				200,
			);
		}
		log.info('valid_session_found_proceeding_to_next_middleware', { pathname });
		await next();
	};
}
