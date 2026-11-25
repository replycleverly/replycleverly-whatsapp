import { createLogger } from './logger';
import { markdownToPlainText, markdownToTelegramHtml, splitMessageText } from './message-text';
import { TELEGRAM_TEXT_LIMIT } from './telegram-text';

const log = createLogger('telegram_bot_api');

/**
 * Minimal Telegram Bot API client for the chat worker — shared by the
 * customer's-own-bot sender, the shared business bot's sender, and the bot's
 * own notices during linking (utils/telegram-link.ts).
 *
 * The token is part of the URL path, so it is never logged and never put into
 * an error: every failure is reported as the method name, the HTTP status and
 * Telegram's own `description`.
 */

const TELEGRAM_API = 'https://api.telegram.org';
const REQUEST_TIMEOUT_MS = 10_000;

export type TelegramCallResult = { ok: true; result: unknown } | { ok: false; httpStatus: number | null; description: string };

/** POST one Bot API method. Never throws. */
export async function callTelegram(token: string, method: string, body: Record<string, unknown>): Promise<TelegramCallResult> {
	try {
		const response = await fetch(`${TELEGRAM_API}/bot${token}/${method}`, {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify(body),
			signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
		});
		const payload = (await response.json().catch(() => null)) as { ok?: boolean; result?: unknown; description?: string } | null;
		if (response.ok && payload?.ok === true) {
			return { ok: true, result: payload.result };
		}
		return {
			ok: false,
			httpStatus: response.status,
			description: typeof payload?.description === 'string' ? payload.description : 'no description',
		};
	} catch (error) {
		return {
			ok: false,
			httpStatus: null,
			description: error instanceof Error ? error.name : 'request_failed',
		};
	}
}

/**
 * Send a reply, split into several messages when it is over Telegram's limit.
 * The text is Markdown (AI replies are written in it); it is sent as Telegram
 * HTML, falling back to plain text if Telegram can't parse the formatting.
 * `target` carries `chat_id` and, for the shared bot, `business_connection_id`.
 * Stops at the first failed piece. Returns whether every piece was sent.
 */
export async function sendTelegramText(
	token: string,
	target: Record<string, unknown>,
	text: string,
	context: Record<string, unknown> = {},
): Promise<boolean> {
	// Split the Markdown source, then format each piece on its own, so a piece
	// never ends inside an HTML tag.
	for (const part of splitMessageText(text, TELEGRAM_TEXT_LIMIT)) {
		let result = await callTelegram(token, 'sendMessage', { ...target, text: markdownToTelegramHtml(part), parse_mode: 'HTML' });
		if (!result.ok && result.httpStatus === 400 && /parse entities/i.test(result.description)) {
			// Formatting Telegram can't read must never cost the reply: resend plain.
			log.warn('send_message_html_rejected_resending_plain', {
				fn: 'sendTelegramText',
				status: 'skipped',
				description: result.description,
				...context,
			});
			result = await callTelegram(token, 'sendMessage', { ...target, text: markdownToPlainText(part) });
		}
		if (!result.ok) {
			log.error('send_message_failed', {
				fn: 'sendTelegramText',
				status: 'error',
				httpStatus: result.httpStatus,
				description: result.description,
				...context,
			});
			return false;
		}
	}
	return true;
}
