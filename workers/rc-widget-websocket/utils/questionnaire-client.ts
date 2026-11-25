import { RC_API_KEY_HEADER } from './rc-api-key';
import { createLogger } from './logger';

const log = createLogger('questionnaire_client');

/**
 * The worker's side of the "conversation ended" questionnaire: two calls to
 * the dashboard.
 *
 * Every rule — is the automation on, are both questionnaire switches on, is the
 * chosen questionnaire published, is this a private chat, has this
 * conversation already had its send — lives in lib/questionnaires on the
 * dashboard, which also creates the personal link and writes the message. The
 * worker only delivers that message from inside the conversation (so it lands
 * in order, right before the CSAT question) and reports whether it went out.
 * Same split as booking-client.ts, for the same reason: one rule, two
 * transports, nothing to keep in sync.
 *
 * Best-effort throughout: an unreachable dashboard means no questionnaire this
 * time, never a broken ending.
 */

/** The customer's widget may be closing; never hold the ending up for long. */
const QUESTIONNAIRE_TIMEOUT_MS = 5_000;

export type PreparedQuestionnaire =
	| { ok: true; invitationId: string; message: string }
	| { ok: false; skipped: string };

/** Ask the dashboard whether to send, and for the message if so. */
export async function prepareConversationEndedQuestionnaire(
	env: Env,
	input: { teamId: string; conversationId: string },
): Promise<PreparedQuestionnaire> {
	const response = await call<PreparedQuestionnaire>(env, 'conversation-ended', input);
	if (!response) return { ok: false, skipped: 'unreachable' };
	if (response.ok && (typeof response.message !== 'string' || !response.message.trim() || typeof response.invitationId !== 'string')) {
		return { ok: false, skipped: 'malformed' };
	}
	return response;
}

/** Report whether the prepared message reached the customer. */
export async function settleConversationEndedQuestionnaire(
	env: Env,
	input: { teamId: string; invitationId: string; delivered: boolean; error?: string | null },
): Promise<void> {
	await call<{ ok: boolean }>(env, 'settle', input);
}

async function call<T>(env: Env, path: string, body: Record<string, unknown>): Promise<T | null> {
	const baseUrl = env.APP_BASE_URL?.trim().replace(/\/+$/, '');
	const apiKey = env.RC_API_KEY?.trim();

	if (!baseUrl) {
		log.warn('app_base_url_not_configured', { fn: 'call', path });
		return null;
	}
	if (!apiKey) {
		log.warn('rc_api_key_not_configured', { fn: 'call', path });
		return null;
	}

	const headers: Record<string, string> = {
		'Content-Type': 'application/json',
		[RC_API_KEY_HEADER]: apiKey,
	};

	// Vercel Deployment Protection bypass (staging/preview only), matching
	// booking-client.ts.
	const bypass = env.VERCEL_PROTECTION_BYPASS?.trim();
	if (bypass) {
		headers['x-vercel-protection-bypass'] = bypass;
		headers['x-vercel-set-bypass-cookie'] = 'false';
	}

	const controller = new AbortController();
	const timeout = setTimeout(() => controller.abort(), QUESTIONNAIRE_TIMEOUT_MS);
	const startedAt = Date.now();

	try {
		const response = await fetch(`${baseUrl}/api/internal/questionnaires/${path}`, {
			method: 'POST',
			headers,
			body: JSON.stringify(body),
			signal: controller.signal,
		});
		const durationMs = Date.now() - startedAt;

		if (!response.ok) {
			log.error('questionnaire_call_failed', {
				fn: 'call',
				path,
				status: 'error',
				httpStatus: response.status,
				durationMs,
			});
			return null;
		}

		const payload = (await response.json().catch(() => null)) as T | null;
		if (!payload) {
			log.error('questionnaire_call_unparseable', { fn: 'call', path, status: 'error', durationMs });
			return null;
		}

		log.info('questionnaire_call_completed', { fn: 'call', path, status: 'success', durationMs });
		return payload;
	} catch (error) {
		log.error('questionnaire_call_threw', {
			fn: 'call',
			path,
			status: 'error',
			durationMs: Date.now() - startedAt,
			error,
		});
		return null;
	} finally {
		clearTimeout(timeout);
	}
}
