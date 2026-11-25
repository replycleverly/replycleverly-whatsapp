import type { Context } from 'hono';

import { createSupabaseClient } from '../utils/supabase';
import { getDefaultWidgetConfig } from './widget-config';
import { hasOrgCreditsRemaining } from '../utils/credits';
import { getTeamConfigFromMetadataDO, resolveBusinessIndustryLabel } from '../utils/team-metadata';
import { wholeKbRetrieval } from '../utils/retrieval';
import { gateChunksForPlan, type KnowledgeChunk } from '../utils/knowledge';
import { PLAN_PERMISSION_CODES } from '../lib/constants/chat-room.constants';
import type { GroupedTeamWithPlanLimit } from '../lib/types/chat-room.types';
import { createLogger } from '../utils/logger';

const log = createLogger('live_token');

/**
 * Voice-call session mint for the embedded widget.
 *
 * The widget's header call button is a TRUE real-time audio-to-audio call
 * (Gemini Live). The browser must NEVER hold the Gemini API key, so this route
 * mints a short-lived EPHEMERAL TOKEN and hands back the session config; the
 * browser then opens the Live websocket itself and streams PCM both ways.
 * Audio bytes never transit the worker — what the worker owns is the part that
 * must not be client-side: the entitlement gate and the KNOWLEDGE BASE.
 *
 * KB grounding: a live audio session can't cheaply do a retrieval round trip
 * per spoken turn, so a broad slice of the team's approved knowledge is
 * front-loaded into the session's system instruction here, using the same
 * whole-KB read and the same premium content gate the chat answer engine uses.
 *
 * Gating (all of it re-checked here and not trusted from the client): the org's
 * plan includes `ai_voice_enabled`, AND the AI Agent step's Agent Type is Voice
 * Only / Text + Voice, AND the org has monthly AI credits left.
 * `widgetMiddleware` has already rejected an unknown/disabled token and an
 * unauthorized session.
 *
 * The credit gate belongs HERE specifically because the mint is the last moment
 * the worker can stop a call: once the browser holds a token it talks to Gemini
 * directly, and nothing server-side sees the session again until it ends.
 *
 * Failures return 200 with `{ error }` so the widget shows a friendly message
 * instead of treating a missing key or a mint hiccup as a hard failure.
 */

/** Fallback Live model when GEMINI_LIVE_MODEL is unset; mirrors lib/ai/providers.ts. */
const DEFAULT_LIVE_MODEL = 'gemini-3.1-flash-live-preview';

/** Mirrors lib/ai-agent/voices.ts (GEMINI_VOICES) — keep the two in sync. */
const GEMINI_VOICE_IDS = new Set([
	'Kore',
	'Aoede',
	'Leda',
	'Zephyr',
	'Autonoe',
	'Callirrhoe',
	'Puck',
	'Charon',
	'Fenrir',
	'Orus',
	'Enceladus',
	'Iapetus',
]);

/** Mirrors lib/ai-agent/voices.ts DEFAULT_GEMINI_VOICE_ID. */
const DEFAULT_VOICE_ID = 'Kore';

/**
 * How much knowledge to front-load. The Live setup message carries the whole
 * system instruction in one frame, so this is bounded on both axes — enough
 * context to answer the opening turns, small enough to keep setup fast.
 */
const MAX_SEED_CHUNKS = 12;
const MAX_SEED_CHARS = 12000;

function asRecord(value: unknown): Record<string, unknown> | null {
	return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
}

/**
 * The wizard's "Advanced Voice Settings" panel, resolved into the shapes the
 * two callers actually need: Live API enum/millisecond values for the setup
 * frame, and plain seconds/minutes for the client-side watchdogs. Resolving it
 * here (rather than shipping the raw config) keeps the widget and the dashboard
 * preview from drifting apart. Mirrors lib/ai-agent/live-voice-settings.ts —
 * keep the two in sync.
 *
 * Two of the six knobs have no Live API equivalent and are handled elsewhere:
 * `speed` becomes a spoken-pace line in the system instruction (below), and
 * `popupDelaySeconds` is a widget-boot concern served by routes/widget-config.ts.
 */
type LiveVoiceSettings = {
	/** realtimeInputConfig.activityHandling */
	activityHandling: 'START_OF_ACTIVITY_INTERRUPTS' | 'NO_INTERRUPTION';
	/** automaticActivityDetection.silenceDurationMs — end-of-turn tolerance. */
	silenceDurationMs: number;
	/**
	 * automaticActivityDetection.startOfSpeechSensitivity. APPROXIMATION: the API
	 * has no "minimum speech length" knob, so a longer configured minimum maps to
	 * the less trigger-happy LOW sensitivity.
	 */
	startOfSpeechSensitivity: 'START_SENSITIVITY_HIGH' | 'START_SENSITIVITY_LOW';
	/** Client watchdog: hang up after this much silence. 0 = never. */
	endSilenceSeconds: number;
	/** Client watchdog: hard cap on call length. 0 = no cap. */
	maxDurationMinutes: number;
};

/** Clamp a config number, falling back when it is missing or unusable. */
function num(value: unknown, fallback: number, min: number, max: number): number {
	const n = typeof value === 'number' && Number.isFinite(value) ? value : fallback;
	return Math.min(Math.max(n, min), max);
}

function resolveVoiceSettings(runtime: Record<string, unknown> | null): LiveVoiceSettings {
	const voice = asRecord(runtime?.voice);
	const advanced = asRecord(voice?.advanced);
	// Defaults mirror defaultAdvancedVoiceSettings() in lib/ai-setup/types.ts.
	const minSilence = num(advanced?.minSilenceSeconds, 0.5, 0, 60);
	const minSpeech = num(advanced?.minSpeechSeconds, 0.35, 0, 60);
	return {
		activityHandling: voice?.allowInterruption === false ? 'NO_INTERRUPTION' : 'START_OF_ACTIVITY_INTERRUPTS',
		silenceDurationMs: Math.round(minSilence * 1000),
		startOfSpeechSensitivity: minSpeech >= 0.5 ? 'START_SENSITIVITY_LOW' : 'START_SENSITIVITY_HIGH',
		endSilenceSeconds: num(advanced?.endSilenceSeconds, 60, 0, 3600),
		maxDurationMinutes: num(advanced?.maxDurationMinutes, 10, 0, 600),
	};
}

/**
 * Spoken-pace instruction for advanced.speed. Prebuilt Live voices expose no
 * rate parameter, so the only honest lever is the prompt — near-normal speeds
 * say nothing at all rather than nagging the model about a non-difference.
 */
function speakingPaceLine(runtime: Record<string, unknown> | null): string | null {
	const speed = num(asRecord(asRecord(runtime?.voice)?.advanced)?.speed, 1, 0.5, 2);
	if (speed <= 0.85) return '- Speak noticeably slower than usual: unhurried, with clear pauses between sentences.';
	if (speed >= 1.15) return '- Speak briskly, a little faster than usual, without running words together.';
	return null;
}

/** Configured Live voice from agent_runtime_config.voice.voiceName. */
function resolveVoiceName(runtime: Record<string, unknown> | null): string {
	const voice = asRecord(runtime?.voice);
	const name = voice?.voiceName;
	if (typeof name === 'string' && GEMINI_VOICE_IDS.has(name.trim())) {
		return name.trim();
	}
	return DEFAULT_VOICE_ID;
}

/**
 * The spoken opener. Prefers the dedicated voice greeting
 * (agent_runtime_config.voice.greeting), then the widget's chat greeting, then
 * a safe default — every lookup guarded so missing config never throws.
 */
function resolveGreeting(runtime: Record<string, unknown> | null, widgetGreeting: string | null, businessName: string): string {
	const voice = asRecord(runtime?.voice);
	const voiceGreeting = voice?.greeting;
	if (typeof voiceGreeting === 'string' && voiceGreeting.trim()) {
		return voiceGreeting.trim();
	}
	if (typeof widgetGreeting === 'string' && widgetGreeting.trim()) {
		return widgetGreeting.trim();
	}
	return `Hi! Thanks for contacting ${businessName}. How can I help you today?`;
}

/** Render the seeded chunks as a plain-text KB block for the system prompt. */
function formatKnowledge(chunks: KnowledgeChunk[]): string {
	const sections: string[] = [];
	let total = 0;
	for (const chunk of chunks.slice(0, MAX_SEED_CHUNKS)) {
		const content = chunk.content?.trim();
		if (!content) continue;
		if (total + content.length > MAX_SEED_CHARS) break;
		total += content.length;
		sections.push(content);
	}
	return sections.join('\n\n---\n\n');
}

/**
 * The spoken-conversation system instruction. Deliberately its own builder
 * rather than the chat one (`buildGeminiContextualSystemPrompt`): that prompt
 * constrains the model to a JSON response schema with image/CTA fields, none
 * of which mean anything on a phone-style call.
 */
function buildVoiceSystemInstruction(params: {
	team: GroupedTeamWithPlanLimit | null;
	businessName: string;
	personaName: string;
	knowledge: string;
}): string {
	const { team, businessName, personaName, knowledge } = params;
	const runtime = asRecord(team?.agent_runtime_config);
	const industry = resolveBusinessIndustryLabel(team?.business_industry);
	const fallback = team?.fallback_response?.trim();

	const lines: string[] = [
		`You are ${personaName}, the AI voice assistant for ${businessName}.`,
		'You are on a live phone-style voice call with a customer. Everything you say is spoken aloud.',
		'',
		'## Business',
		`Name: ${businessName}`,
	];
	if (industry) lines.push(`Industry: ${industry}`);
	if (team?.description?.trim()) lines.push(`About: ${team.description.trim()}`);
	if (team?.industry?.domain_description?.trim()) lines.push(`Context: ${team.industry.domain_description.trim()}`);
	else if (team?.industry?.default_system_instruction?.trim()) {
		lines.push('', '## Industry context', team.industry.default_system_instruction.trim());
	}
	if (team?.custom_instructions?.trim()) {
		lines.push('', '## Owner instructions', team.custom_instructions.trim());
	}

	lines.push(
		'',
		'## How to speak',
		'- Keep answers short and conversational — one or two sentences, the way a person speaks.',
		'- Never read out markdown, bullet characters, URLs, or code. Say them in words instead.',
		'- Use natural spoken numbers and dates.',
		// Barge-in is enforced by realtimeInputConfig.activityHandling on the
		// client; the prompt only has to agree with it. With interruption off the
		// API drops the caller's audio mid-answer, so telling the model to stop
		// and listen would describe a thing that cannot happen.
		asRecord(runtime?.voice)?.allowInterruption === false
			? '- Finish your sentence before pausing; the caller cannot interrupt you mid-answer, so keep every reply short.'
			: '- Let the caller interrupt you; stop and listen when they do.',
	);
	const paceLine = speakingPaceLine(runtime);
	if (paceLine) lines.push(paceLine);

	lines.push(
		'',
		'## Grounding',
		'- Answer ONLY from the knowledge below and the business details above.',
		'- Never invent prices, availability, policies, or promises.',
	);

	if (fallback) {
		lines.push(`- When the knowledge does not cover the question, say: "${fallback}"`);
	} else {
		lines.push('- When the knowledge does not cover the question, say so briefly and offer to pass the caller to the team.');
	}

	lines.push('', '## Knowledge base', knowledge.trim() ? knowledge : '(No knowledge has been added for this business yet.)');

	// Language policy: mirror the caller only when the owner asked for it.
	const voice = asRecord(runtime?.voice);
	lines.push(
		'',
		voice?.autoDetectLanguage
			? "LANGUAGE: detect the caller's spoken language and reply in that same language."
			: "LANGUAGE: reply only in the business's primary language; do not switch languages.",
	);

	return lines.join('\n');
}

/**
 * Mint a Gemini ephemeral auth token (v1alpha auth_tokens). Short expiry, single
 * use, so a leaked token is near-useless. Returns null on any failure — the
 * caller turns that into a friendly client-side message, never the raw key.
 */
async function mintEphemeralToken(apiKey: string): Promise<string | null> {
	const nowMs = Date.now();
	// A session may be STARTED within this window…
	const newSessionExpireTime = new Date(nowMs + 2 * 60 * 1000).toISOString(); // 2 min
	// …and the token itself stays valid a little longer to cover call setup.
	const expireTime = new Date(nowMs + 30 * 60 * 1000).toISOString(); // 30 min

	try {
		const res = await fetch(`https://generativelanguage.googleapis.com/v1alpha/auth_tokens?key=${apiKey}`, {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({ uses: 1, expireTime, newSessionExpireTime }),
		});
		if (!res.ok) {
			let detail = '';
			try {
				detail = (await res.text()).slice(0, 300).replace(/\s+/g, ' ');
			} catch {
				/* ignore body read errors */
			}
			log.error('mint_failed_http', { httpStatus: res.status, detail });
			return null;
		}
		const data = (await res.json()) as { name?: string };
		// The ephemeral token comes back in `name` per the v1alpha auth_tokens API.
		return data.name || null;
	} catch (error) {
		log.error('mint_error', { error });
		return null;
	}
}

export async function handleLiveToken(c: Context): Promise<Response> {
	const env = c.env as Env;
	const widgetToken = (c.req.query('widget_token') ?? '').trim();

	const apiKey = env.GEMINI_API_KEY ?? env.GEMINI_KEY;
	if (!apiKey) {
		log.error('no_gemini_api_key_configured');
		return c.json({ error: 'Voice is not available right now.' }, 200);
	}

	// Re-check the gate server-side. The widget already hides the button when
	// voice is off, but a hidden button is not a permission check. This read is
	// KV-cached, so it costs nothing on the hot path.
	const config = await getDefaultWidgetConfig(env, widgetToken, '');
	if (!config.voice_enabled) {
		log.info('voice_not_enabled_for_widget', { widgetToken });
		return c.json({ error: 'Voice calling is not enabled.' }, 403);
	}

	const teamId = config.team_id;
	if (!teamId) {
		return c.json({ error: 'Voice is not available right now.' }, 200);
	}

	const supabase = createSupabaseClient(env);
	const teamConfig = await getTeamConfigFromMetadataDO(env, teamId).catch((error) => {
		log.error('load_team_config_failed', { error });
		return null;
	});

	// Monthly credit allowance, checked BEFORE the KB read and the mint so an
	// org that is out of credits costs nothing to turn away.
	//
	// Read-only, unlike the chat path's check-and-increment: a call's price is
	// not known until it ends (see routes/voice-recording.ts), so there is no
	// figure to reserve here. That leaves the last permitted call free to run
	// past the allowance — bounded overage, in exchange for never cutting off
	// a caller mid-sentence.
	if (!(await hasOrgCreditsRemaining(env, teamId, teamConfig?.org_id ?? null))) {
		log.info('monthly_ai_credits_exhausted_refusing_call', { teamId, orgId: teamConfig?.org_id ?? null });
		return c.json({ error: 'This assistant has reached its monthly usage limit. Please try again later.' }, 200);
	}

	// Seed the session with a broad slice of the KB — same whole-KB read and
	// same premium content gate the chat answer engine applies. Best effort: a
	// retrieval failure must not block the call, it just means a thinner prompt.
	let knowledge = '';
	try {
		// No content-type hint: a call has no single "turn" to classify, so the
		// seed is the whole approved KB in its natural order, capped below.
		const chunks = await wholeKbRetrieval(supabase, teamId, null);
		const imageEnabled = teamConfig?.permissions?.[PLAN_PERMISSION_CODES.AI_IMAGE_RESPONSES_ENABLED]?.plan_limit === 'true';
		knowledge = formatKnowledge(gateChunksForPlan(chunks, imageEnabled));
	} catch (error) {
		log.error('knowledge_seed_failed', { error });
	}

	// The business name is the team name; the persona name is the widget's
	// agent display name (the same one the chat header shows).
	const businessName = teamConfig?.name?.trim() || config.bot_name || 'our team';
	const personaName = teamConfig?.agent_display_name?.trim() || config.bot_name || 'the assistant';
	const runtime = asRecord(teamConfig?.agent_runtime_config);

	const ephemeral = await mintEphemeralToken(apiKey);
	if (!ephemeral) {
		return c.json({ error: 'Voice is temporarily unavailable. Please try again.' }, 200);
	}

	return c.json(
		{
			token: ephemeral,
			model: (env.GEMINI_LIVE_MODEL ?? '').trim() || DEFAULT_LIVE_MODEL,
			voiceName: resolveVoiceName(runtime),
			systemInstruction: buildVoiceSystemInstruction({ team: teamConfig, businessName, personaName, knowledge }),
			greeting: resolveGreeting(runtime, config.greeting_message ?? null, businessName),
			// The owner's Advanced Voice Settings, pre-resolved into Live API
			// values + watchdog seconds (see resolveVoiceSettings).
			voiceSettings: resolveVoiceSettings(runtime),
		},
		200,
	);
}
