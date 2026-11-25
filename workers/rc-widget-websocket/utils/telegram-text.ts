/**
 * Pure helpers for inbound Telegram messages — no imports, so the Node test
 * runner can load them directly (utils/telegram-text.test.ts). Used by the
 * Telegram provider (utils/channel-providers.ts) and the shared bot's route
 * (routes/telegram-business-webhook.ts). Outbound text helpers shared with
 * other channels live in utils/message-text.ts.
 */

function isRecord(v: unknown): v is Record<string, unknown> {
	return !!v && typeof v === 'object' && !Array.isArray(v);
}
function str(v: unknown): string | null {
	return typeof v === 'string' && v.length > 0 ? v : null;
}

/** Telegram rejects a message text longer than this. */
export const TELEGRAM_TEXT_LIMIT = 4096;

/** Words shown for a message with no text, so agents see something arrived. */
const TELEGRAM_MEDIA_PLACEHOLDERS: Array<[string, string]> = [
	['photo', '[Sent a photo]'],
	['video', '[Sent a video]'],
	['video_note', '[Sent a video message]'],
	['animation', '[Sent a GIF]'],
	['voice', '[Sent a voice message]'],
	['audio', '[Sent an audio file]'],
	['document', '[Sent a file]'],
	['sticker', '[Sent a sticker]'],
	['location', '[Shared a location]'],
	['venue', '[Shared a location]'],
	['contact', '[Shared a contact]'],
	['poll', '[Sent a poll]'],
];

/**
 * The text to ingest for one Telegram message: its text, else a placeholder
 * for the media kind followed by any caption. null when there is nothing
 * worth showing (service messages, joins, pins …).
 */
export function telegramMessageText(message: Record<string, unknown>): string | null {
	const text = str(message.text);
	if (text) return text;
	const caption = str(message.caption);
	const placeholder = TELEGRAM_MEDIA_PLACEHOLDERS.find(([key]) => message[key] != null)?.[1] ?? null;
	if (placeholder && caption) return `${placeholder}\n${caption}`;
	return placeholder ?? caption;
}

/** "First Last", else "@username", else null. */
export function telegramDisplayName(user: Record<string, unknown> | null): string | null {
	if (!isRecord(user)) return null;
	const name = [str(user.first_name), str(user.last_name)].filter(Boolean).join(' ');
	if (name) return name;
	const username = str(user.username);
	return username ? `@${username}` : null;
}
