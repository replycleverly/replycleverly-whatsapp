/**
 * CSAT for worker-backed conversations: the per-team config, the prompt the
 * customer receives, and — re-exported from ./csat-rating — the rating contract
 * itself (pending window, rating parser). The dashboard's lib/ai/csat.ts is the
 * mirror of this file; keep both in sync.
 *
 * Three columns on `conversations` (drizzle/conversations_csat_columns.sql):
 *   csat_requested_at : the request was sent (NULL = never asked)
 *   csat_rating       : the captured 1–5 score (NULL = not rated)
 *   csat_rated_at     : when that score came in
 * Awaiting a reply is therefore requested-and-not-yet-rated WITHIN the reply
 * window (CSAT_REPLY_WINDOW_MS); there is no separate pending flag, and nothing
 * CSAT-related lives in metadata anymore.
 *
 * The worker both CAPTURES ratings (for requests the dashboard's Resolve flow
 * sent) and, since the idle-CSAT path, SENDS them itself: a conversation the AI
 * handled alone and that goes quiet gets the request from the ChatRoom alarm
 * (see ChatRoom.maybeSendIdleCsatPrompt), which is why the config reader and
 * the prompt composer live here.
 *
 * The after-chat FOLLOW-UP ladder (nudge → end session) is configured in the
 * same column and read through the same call, so it lives here too — the alarm
 * needs both blocks together and they must agree about which one fires first.
 */

import type { SupabaseClient } from '@supabase/supabase-js';
import { CSAT_EMOJI_FACES } from './csat-rating';
import { createLogger } from './logger';

const log = createLogger('csat');

export const CSAT_THANK_YOU_MESSAGE = 'Thank you for your feedback!';

/* The rating contract lives in ./csat-rating (dependency-free + unit-tested);
   it is re-exported here so existing importers keep one CSAT module. */
export { CSAT_EMOJI_FACES, CSAT_REPLY_WINDOW_MS, hasCsatBeenHandled, hasCsatRating, isCsatPending, parseCsatRating } from './csat-rating';
export type { CsatState } from './csat-rating';

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/* ────────────────────────────────────────────────────────────────────────
   Config + prompt composition (mirrors lib/ai/csat.ts + lib/tickets/csat-display.ts)
   ──────────────────────────────────────────────────────────────────────── */

export type CsatRatingStyle = 'emoji' | 'numbers' | 'stars' | 'emoji_number';

const CSAT_RATING_STYLES: CsatRatingStyle[] = ['emoji', 'numbers', 'stars', 'emoji_number'];

/** Per-team post-chat CSAT settings (teams.customer_service_config.csat). */
export type CsatConfig = {
	enabled: boolean;
	promptMessage: string;
	ratingStyle: CsatRatingStyle;
};

/** Must match DEFAULT_CSAT_PROMPT_MESSAGE in lib/ai-setup/types.ts. */
export const DEFAULT_CSAT_PROMPT_MESSAGE =
	'Thanks for chatting with us! How would you rate this conversation? Please reply with a number from 1 to 5 (5 = excellent).';

/**
 * Defaults for a team whose config simply omits the csat block — these mirror
 * defaultCustomerServiceConfig() in the dashboard, which is what the Resolve
 * flow reads, so both entry points behave identically for the same team.
 * A config that cannot be READ at all is a different case: see getCsatConfig.
 */
const DEFAULTS: CsatConfig = {
	enabled: true,
	promptMessage: DEFAULT_CSAT_PROMPT_MESSAGE,
	ratingStyle: 'emoji',
};

/** The glyph shown for one score under the chosen style. */
export function ratingDisplay(style: CsatRatingStyle, score: number): string {
	const n = Math.min(5, Math.max(1, Math.round(score)));
	switch (style) {
		case 'numbers':
			return String(n);
		case 'stars':
			return '★'.repeat(n) + '☆'.repeat(5 - n);
		case 'emoji_number':
			return `${CSAT_EMOJI_FACES[n - 1]} ${n}`;
		case 'emoji':
		default:
			return CSAT_EMOJI_FACES[n - 1] ?? String(n);
	}
}

/** The 1–5 scale as one line — chat has no rating buttons, so the options ship
 *  inside the message. Mirrors csatScaleLine in lib/tickets/csat-display.ts. */
export function csatScaleLine(style: CsatRatingStyle): string {
	return [1, 2, 3, 4, 5].map((score) => ratingDisplay(style, score)).join('  ');
}

/** The full message the customer receives: the owner's request + the scale. */
export function buildCsatPromptMessage(csat: CsatConfig): string {
	return `${csat.promptMessage.trim()}\n\n${csatScaleLine(csat.ratingStyle)}`;
}

/* ────────────────────────────────────────────────────────────────────────
   After-chat follow-up (teams.customer_service_config.followUp)
   ──────────────────────────────────────────────────────────────────────── */

/**
 * The wind-down ladder for a conversation the customer walked away from:
 * one nudge, then — still nothing — the session ends. Mirrors the `followUp`
 * block in lib/ai-setup/types.ts; keep the defaults and bounds in sync.
 */
export type FollowUpConfig = {
	enabled: boolean;
	nudgeAfterSeconds: number;
	nudgeMessage: string;
	endAfterNudgeSeconds: number;
};

/** Must match DEFAULT_FOLLOW_UP_NUDGE_MESSAGE in lib/ai-setup/types.ts. */
export const DEFAULT_FOLLOW_UP_NUDGE_MESSAGE = 'Do you have any further questions?';

const FOLLOW_UP_DEFAULTS: FollowUpConfig = {
	enabled: true,
	nudgeAfterSeconds: 180,
	nudgeMessage: DEFAULT_FOLLOW_UP_NUDGE_MESSAGE,
	endAfterNudgeSeconds: 60,
};

/** Bounds enforced by the dashboard save; re-applied here so a hand-edited
 *  row cannot park a DO alarm a day out. */
const NUDGE_AFTER_SECONDS_RANGE = { min: 30, max: 3600 };
const END_AFTER_NUDGE_SECONDS_RANGE = { min: 15, max: 3600 };

function clampSeconds(value: unknown, range: { min: number; max: number }, fallback: number): number {
	if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
	return Math.min(range.max, Math.max(range.min, Math.round(value)));
}

/** Parse a raw teams.customer_service_config value into FollowUpConfig. */
export function parseFollowUpConfig(raw: unknown): FollowUpConfig {
	const config = isRecord(raw) ? raw : {};
	const followUp = isRecord(config.followUp) ? config.followUp : {};

	return {
		enabled: typeof followUp.enabled === 'boolean' ? followUp.enabled : FOLLOW_UP_DEFAULTS.enabled,
		nudgeAfterSeconds: clampSeconds(followUp.nudgeAfterSeconds, NUDGE_AFTER_SECONDS_RANGE, FOLLOW_UP_DEFAULTS.nudgeAfterSeconds),
		nudgeMessage:
			typeof followUp.nudgeMessage === 'string' && followUp.nudgeMessage.trim().length > 0
				? followUp.nudgeMessage
				: FOLLOW_UP_DEFAULTS.nudgeMessage,
		endAfterNudgeSeconds: clampSeconds(
			followUp.endAfterNudgeSeconds,
			END_AFTER_NUDGE_SECONDS_RANGE,
			FOLLOW_UP_DEFAULTS.endAfterNudgeSeconds,
		),
	};
}

/** Parse a raw teams.customer_service_config value into CsatConfig. */
export function parseCsatConfig(raw: unknown): CsatConfig {
	const config = isRecord(raw) ? raw : {};
	const csat = isRecord(config.csat) ? config.csat : {};

	const promptMessage =
		typeof csat.promptMessage === 'string' && csat.promptMessage.trim().length > 0 ? csat.promptMessage : DEFAULTS.promptMessage;

	return {
		enabled: typeof csat.enabled === 'boolean' ? csat.enabled : DEFAULTS.enabled,
		promptMessage,
		ratingStyle: CSAT_RATING_STYLES.includes(csat.ratingStyle as CsatRatingStyle)
			? (csat.ratingStyle as CsatRatingStyle)
			: DEFAULTS.ratingStyle,
	};
}

/**
 * Read teams.customer_service_config → csat for a team.
 *
 * Never throws. On a read failure it returns `enabled: false` rather than the
 * defaults: sending an unsolicited message to a customer off the back of a
 * config we could not read is the wrong way to fail. A row that simply has no
 * csat block still gets DEFAULTS, matching the dashboard.
 */
export async function getCsatConfig(supabase: SupabaseClient, teamId: string): Promise<CsatConfig> {
	return (await getPostChatConfig(supabase, teamId)).csat;
}

/**
 * Read BOTH post-chat blocks — the CSAT request and the follow-up ladder — in
 * one round trip, since the alarm path needs them together and they share a
 * column.
 *
 * Same failure rule as getCsatConfig, applied to both: a config we could not
 * read disables the feature rather than falling back to defaults. Sending an
 * unsolicited message to a customer off the back of an unreadable config is
 * the wrong way to fail, and that goes double for one that also closes their
 * chat.
 */
export async function getPostChatConfig(supabase: SupabaseClient, teamId: string): Promise<{ csat: CsatConfig; followUp: FollowUpConfig }> {
	const disabled = { csat: { ...DEFAULTS, enabled: false }, followUp: { ...FOLLOW_UP_DEFAULTS, enabled: false } };
	if (!teamId) return disabled;
	try {
		const { data, error } = await supabase.from('teams').select('customer_service_config').eq('id', teamId).maybeSingle();
		if (error || !data) {
			if (error) log.error('read_customer_service_config_failed', { teamId, error });
			return disabled;
		}
		return {
			csat: parseCsatConfig(data.customer_service_config),
			followUp: parseFollowUpConfig(data.customer_service_config),
		};
	} catch (error) {
		log.error('config_lookup_failed', { teamId, error });
		return disabled;
	}
}
