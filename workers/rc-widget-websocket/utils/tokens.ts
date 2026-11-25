import { MESSAGE_SENDER_TYPE } from '../lib/constants/chat-room.constants';
import jwt from 'jsonwebtoken';
import { WidgetConfig } from '../routes/widget-config';
import { createConversation } from './conversations';
import { parseUserAgent } from './user-agent';
import type { HonoRequest } from 'hono';
import { createLogger } from './logger';

const log = createLogger('tokens');

export const SESSION_TOKEN_TTL_SECONDS = 2 * 24 * 60 * 60; // 2 days
export const CONTACT_FORM_TOKEN_TTL_SECONDS = 0.2 * 60; // 30 seconds
const SESSION_TOKEN_ALGORITHM = 'HS256';

export type ConversationTokenPayload = {
	team_id: string;
	conversation_id: string;
	widget_token: string;
	role: typeof MESSAGE_SENDER_TYPE.USER;
	exp: number;
	visitor_id: string;
};

export function extractSessionToken(request: HonoRequest): string | null {
	const token = request.header('Authorization');
	if (typeof token !== 'string' || token.trim() === '') {
		return null;
	}
	return token.replace('Bearer ', '');
}

export async function createSessionToken({ secret, payload }: { secret: string; payload: ConversationTokenPayload }): Promise<string> {
	try {
		log.info('creating_session_token', { payload });
		return jwt.sign(payload, secret, { algorithm: SESSION_TOKEN_ALGORITHM });
	} catch (error) {
		log.error('sign_token_failed', { error });
		throw error;
	}
}

export async function verifySessionToken(token: string, secret: string): Promise<ConversationTokenPayload | null> {
	try {
		const decoded = jwt.verify(token, secret, {
			algorithms: [SESSION_TOKEN_ALGORITHM],
		}) as ConversationTokenPayload;
		log.info('verified_token', { decoded });
		return decoded;
	} catch (error) {
		log.error('verify_token_failed', { error });
		return null;
	}
}

export async function verifyFormSessionToken(token: string, secret: string): Promise<ConversationTokenPayload | null> {
	try {
		return jwt.verify(token, secret, {
			algorithms: [SESSION_TOKEN_ALGORITHM],
		}) as ConversationTokenPayload;
	} catch (error) {
		if (error instanceof jwt.TokenExpiredError) {
			const decoded = jwt.decode(token) as ConversationTokenPayload;
			log.info('token_expired_returning_decoded_token', { decoded });
			return decoded;
		}
		log.error('verify_token_failed', { error });
		return null;
	}
}

export const expireDate = (ttl: number) => {
	return Math.floor(Date.now() / 1000) + ttl;
};

export const generateVisitorId = () => {
	return `visitor-${crypto.randomUUID().slice(0, 13)}`;
};

/**
 * Start a fresh conversation for this visitor and mint the session token that
 * addresses it. Returns the id alongside the token because the caller has to
 * tell the widget which conversation its new token now points at — a client
 * still holding the previous conversation id would be rejected by the ChatRoom
 * WebSocket, which requires token.conversation_id === the room it connects to.
 */
/**
 * Cloudflare's country code, or undefined when it does not name a real country.
 *
 * 'XX' is Cloudflare's own "could not determine" value and 'T1' means the
 * request came out of Tor — both are placeholders, not places, so they are
 * dropped rather than stored and later rendered as a country in the inbox.
 */
function normalizeCountryCode(country: string | null | undefined): string | undefined {
	const code = (country ?? '').trim().toUpperCase();
	if (!/^[A-Z]{2}$/.test(code) || code === 'XX' || code === 'T1') return undefined;
	return code;
}

export const createConversationToken = async ({
	env,
	config,
	widgetToken,
	visitorId,
	userAgent,
	country,
}: {
	env: Env;
	config: WidgetConfig;
	widgetToken: string;
	visitorId: string;
	/** The visitor's User-Agent header, for conversation_metadata. */
	userAgent?: string | null;
	/** ISO 3166-1 alpha-2 from Cloudflare, for conversation_metadata. */
	country?: string | null;
}): Promise<{ sessionToken: string; conversationId: string }> => {
	// conversation_metadata is written once, with the row — there is no later
	// update path — so the UA has to be resolved here rather than on first
	// message. parseUserAgent leaves everything null for an absent header, which
	// is exactly what the inbox renders as "no device recorded".
	const { browser, os, deviceType } = parseUserAgent(userAgent);
	const conversationId = await createConversation({
		env,
		visitorId: visitorId,
		teamId: config.team_id,
		contactId: null,
		chatbotScriptId: config.chatbot_script_id,
		status: 'open',
		guestEmail: null,
		metadata: {},
		channel: 'web',
		conversationMeta: {
			user_agent: userAgent?.trim() || undefined,
			browser: browser ?? undefined,
			os: os ?? undefined,
			device_type: deviceType,
			country: normalizeCountryCode(country),
		},
	});
	const expDate = expireDate(SESSION_TOKEN_TTL_SECONDS);
	const newSessionToken = await createSessionToken({
		secret: env.WIDGET_SESSION_SECRET,
		payload: {
			conversation_id: conversationId,
			widget_token: widgetToken ?? '',
			role: MESSAGE_SENDER_TYPE.USER,
			exp: expDate,
			visitor_id: visitorId,
			team_id: config.team_id,
		},
	});
	return { sessionToken: newSessionToken, conversationId };
};
