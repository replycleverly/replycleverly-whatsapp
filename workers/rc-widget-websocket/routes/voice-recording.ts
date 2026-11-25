import type { Context } from 'hono';
import { z } from 'zod';

import { extractSessionToken, verifySessionToken } from '../utils/tokens';
import { deleteVoiceRecording, MAX_MESSAGE_ATTACHMENT_BYTES, saveVoiceRecording } from '../utils/attachments';
import { getUuidV7 } from '../utils/keys';
import { createSupabaseClient, createAttachmentMessage, insertMessage, logCreditUsageToLedger } from '../utils/supabase';
import { captureVoicedContactDetailsFromTurn } from '../utils/contact-capture';
import { getTeamConfigFromMetadataDO } from '../utils/team-metadata';
import { recordOrgCreditsSpent } from '../utils/credits';
import { MESSAGE_SENDER_TYPE } from '../lib/constants/chat-room.constants';
import { getDefaultWidgetConfig } from './widget-config';
import { createLogger } from '../utils/logger';

const log = createLogger('voice_recording');

/**
 * Voice-call persistence — transcript, recording and credits.
 *
 * Audio streams browser↔Gemini directly (see routes/live-token.ts), so the
 * worker never sees a frame of it. That leaves the browser as the only place
 * the call exists, and these two endpoints are how it hands the record back:
 *
 *   POST /widget/voice/turn   one spoken turn, as it is transcribed
 *   POST /widget/voice/end    the recording + the call's token usage
 *
 * Turns are posted AS THEY HAPPEN rather than batched at the end, so a visitor
 * who closes the tab mid-call still leaves a transcript behind — only the
 * audio, which can only be uploaded once complete, is lost with them.
 *
 * These persist and bill; they never trigger an AI reply. The assistant has
 * already answered out loud by the time a turn arrives, so routing it through
 * the normal ChatRoom ingest would produce a duplicate typed answer.
 *
 * TRUST: everything here is reported by the page — transcript text, duration
 * and token counts alike. That is inherent to streaming audio straight to
 * Gemini; moving the audio through the worker is what would make it
 * authoritative. The caps below bound the damage rather than prevent it.
 */

/** Bounds on client-reported values — a tampered page cannot bill unbounded. */
const MAX_TURN_CHARS = 4000;
const MAX_CALL_TOKENS = 5_000_000;
const MAX_CALL_MS = 4 * 60 * 60 * 1000; // 4 hours

/**
 * Voice pricing, mirroring the `token_credits` generated column in
 * lib/db/schema.ts: 1 credit per 1000 tokens, with a 15-credit floor per call.
 * Keep the two in sync — they are meant to agree row for row.
 */
const VOICE_CREDIT_FLOOR = 15;
const TOKENS_PER_CREDIT = 1000;

export function voiceCreditsForTokens(totalTokens: number): number {
	return Math.max(Math.ceil(totalTokens / TOKENS_PER_CREDIT), VOICE_CREDIT_FLOOR);
}

const turnSchema = z.object({
	role: z.enum(['user', 'assistant']),
	text: z.string().trim().min(1).max(MAX_TURN_CHARS),
	/**
	 * The assistant's PREVIOUS spoken turn — the question this answer replies to.
	 * Only the browser knows that pairing (the worker never sees the exchange),
	 * and it is what lets a bare "Rafi" be read as a name. Optional: widgets
	 * embedded before this shipped do not send it, and capture still runs.
	 */
	question: z.string().trim().max(MAX_TURN_CHARS).optional(),
});

/** Resolve the caller's session, or null when the token is missing/invalid. */
async function resolveSession(c: Context) {
	const token = extractSessionToken(c.req);
	const session = await verifySessionToken(token ?? '', c.env.WIDGET_SESSION_SECRET as string);
	if (!session?.conversation_id) return null;
	return session;
}

/**
 * Voice must be enabled for this widget before anything is written. Without
 * it, a valid chat session could post arbitrary "transcript" into a
 * conversation on a team that never turned voice on.
 */
async function assertVoiceEnabled(c: Context): Promise<boolean> {
	const widgetToken = (c.req.query('widget_token') ?? '').trim();
	const config = await getDefaultWidgetConfig(c.env as Env, widgetToken, '');
	return config.voice_enabled === true;
}

/** POST /widget/voice/turn — persist one transcribed turn of a live call. */
export async function handleVoiceTurn(c: Context) {
	const session = await resolveSession(c);
	if (!session) return c.json({ error: 'Unauthorized' }, 401);
	if (!(await assertVoiceEnabled(c))) return c.json({ error: 'Voice calling is not enabled.' }, 403);

	const parsed = turnSchema.safeParse(await c.req.json().catch(() => null));
	if (!parsed.success) {
		return c.json({ error: 'Invalid turn payload' }, 400);
	}

	const supabase = createSupabaseClient(c.env as Env);
	const message = await insertMessage(supabase, {
		conversation_id: session.conversation_id,
		content: parsed.data.text,
		// The caller's speech is a customer message; the assistant's is a bot
		// message — so a voice call reads in the inbox like any other thread.
		sender_type: parsed.data.role === 'user' ? MESSAGE_SENDER_TYPE.USER : MESSAGE_SENDER_TYPE.BOT,
	});
	if (!message) {
		return c.json({ error: 'Failed to save transcript' }, 500);
	}

	// Data collection: persist details the caller spoke onto the conversation's
	// contact record — the voice equivalent of the ChatRoom DO's per-message
	// capture. Without it a caller who answers "what's your name?" out loud
	// leaves a transcript but never a contact. Fire-and-forget: the widget is
	// mid-call, and a capture failure must never cost it a transcript turn.
	if (parsed.data.role === 'user') {
		c.executionCtx.waitUntil(
			captureVoicedContactDetailsFromTurn(supabase, {
				conversationId: session.conversation_id,
				teamId: session.team_id,
				answer: parsed.data.text,
				question: parsed.data.question ?? null,
			}),
		);
	}

	return c.json({ ok: true, message_id: message.id }, 200);
}

const endSchema = z.object({
	duration_ms: z.coerce.number().int().min(0).max(MAX_CALL_MS).default(0),
	input_tokens: z.coerce.number().int().min(0).max(MAX_CALL_TOKENS).default(0),
	output_tokens: z.coerce.number().int().min(0).max(MAX_CALL_TOKENS).default(0),
	thinking_tokens: z.coerce.number().int().min(0).max(MAX_CALL_TOKENS).default(0),
});

/** "2m 14s" / "48s" — the call length as it reads in the transcript. */
function formatDuration(ms: number): string {
	const total = Math.round(ms / 1000);
	const minutes = Math.floor(total / 60);
	const seconds = total % 60;
	return minutes > 0 ? `${minutes}m ${seconds}s` : `${seconds}s`;
}

/**
 * POST /widget/voice/end — close out a call: store the recording alongside the
 * transcript and bill it.
 *
 * Multipart, because it carries the audio blob. The recording is stored in the
 * private voice bucket and referenced from the summary message's metadata, so
 * it is never reachable through the public attachments CDN.
 *
 * Credits are logged even when the upload fails — the call happened and
 * consumed model time either way.
 */
export async function handleVoiceEnd(c: Context) {
	const session = await resolveSession(c);
	if (!session) return c.json({ error: 'Unauthorized' }, 401);
	if (!(await assertVoiceEnabled(c))) return c.json({ error: 'Voice calling is not enabled.' }, 403);

	let form: FormData;
	try {
		form = await c.req.formData();
	} catch {
		return c.json({ error: 'Invalid form data' }, 400);
	}

	const parsed = endSchema.safeParse({
		duration_ms: form.get('duration_ms') ?? 0,
		input_tokens: form.get('input_tokens') ?? 0,
		output_tokens: form.get('output_tokens') ?? 0,
		thinking_tokens: form.get('thinking_tokens') ?? 0,
	});
	if (!parsed.success) {
		return c.json({ error: 'Invalid call summary' }, 400);
	}

	const env = c.env as Env;
	const supabase = createSupabaseClient(env);
	const conversationId = session.conversation_id;
	const teamId = session.team_id;

	// The recording goes to the private voice bucket (never the public CDN one),
	// keyed by the summary message's id — so the id is minted first, the audio is
	// stored, and the summary row is written last carrying the key in its
	// metadata. A recording is deliberately NOT a message_attachments row: every
	// attachment reader in the worker turns a path into a public URL, which would
	// be a dead link here. The dashboard resolves metadata.voice_recording into a
	// short-lived signed link after checking the agent's access.
	const summaryId = getUuidV7();
	let recording: Awaited<ReturnType<typeof saveVoiceRecording>> = null;
	const audio = form.get('audio');
	if (audio instanceof File && audio.size > 0 && audio.size <= MAX_MESSAGE_ATTACHMENT_BYTES) {
		recording = await saveVoiceRecording(env, { teamId, conversationId, messageId: summaryId, file: audio });
	} else if (audio instanceof File && audio.size > MAX_MESSAGE_ATTACHMENT_BYTES) {
		log.warn('recording_exceeds_attachment_size_cap_transcript_kept_audio_dropped', {
			conversationId,
			size: audio.size,
		});
	}

	// Summary message: the row that makes a call visible in a transcript that
	// would otherwise jump from one spoken turn to the next.
	const summary = await createAttachmentMessage(supabase, {
		id: summaryId,
		conversation_id: conversationId,
		content: `Voice call · ${formatDuration(parsed.data.duration_ms)}`,
		sender_type: MESSAGE_SENDER_TYPE.BOT,
		metadata: recording ? { voice_recording: { ...recording, duration_ms: parsed.data.duration_ms } } : {},
	});
	if (!summary && recording) {
		// No message points at the audio, so nobody could ever play it.
		await deleteVoiceRecording(env, recording.key);
		recording = null;
	}

	// Bill the call: one voice_reply row, priced from the reported token usage
	// with the same 15-credit floor the token_credits column applies.
	const teamConfig = await getTeamConfigFromMetadataDO(env, teamId).catch(() => null);
	const totalTokens = parsed.data.input_tokens + parsed.data.output_tokens + parsed.data.thinking_tokens;
	const credits = voiceCreditsForTokens(totalTokens);
	if (teamConfig?.org_id) {
		await logCreditUsageToLedger(supabase, {
			orgId: teamConfig.org_id,
			teamId,
			conversationId,
			action: 'voice_reply',
			credits,
			inputTokens: parsed.data.input_tokens,
			outputTokens: parsed.data.output_tokens,
			thinkingTokens: parsed.data.thinking_tokens,
			aiModel: (env.GEMINI_LIVE_MODEL ?? '').trim() || null,
			aiFamily: 'gemini',
		});
		// Push the spend into the org's hot counter immediately. The ledger
		// write above is authoritative but invisible to the allowance check
		// until the next re-sync, and a call costs 15 credits minimum — long
		// enough at that price to let several more calls start on a stale count.
		await recordOrgCreditsSpent(env, teamId, teamConfig.org_id, credits);
	} else {
		log.error('org_id_unresolved_call_not_billed', { teamId, conversationId });
	}

	return c.json({ ok: true, recorded: Boolean(recording), credits }, 200);
}
