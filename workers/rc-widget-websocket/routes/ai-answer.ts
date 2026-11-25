import { createSupabaseClient } from '../utils/supabase';
import { generateChatAnswer } from '../utils/answer-engine';
import { needsDataCollectionAsk } from '../utils/gemini/gemini-templates';
import { getAllowedContentTypesFromMetadataDO, getTeamConfigFromMetadataDO, resolveBusinessIndustryLabel } from '../utils/team-metadata';
import { deferToDataCollectionAsk, preprocessConversationTurn } from '../utils/escalation-detector';
import { MESSAGE_SENDER_TYPE } from '../lib/constants/chat-room.constants';
import type { ConversationTurnResult } from '../lib/types/escalation-detector.types';
import type { MessageRecord } from '../lib/types/supabase.types';
import { createLogger } from '../utils/logger';

const log = createLogger('ai_answer');

type AiAnswerHistoryEntry = { role?: string; content?: string };
type AiAnswerRequest = {
	teamId?: string;
	message?: string;
	history?: AiAnswerHistoryEntry[];
	/** Set only by the dashboard's AI Agent preview chat: behave as if data collection were OFF. */
	skipDataCollection?: boolean;
};

/**
 * Stateless AI answer — the dashboard "test chat" backend.
 *
 * Runs the SAME intent-engine + retrieval + `generateAnswer` pipeline the live
 * widget uses (`ChatRoom.handleUnassignedCustomerMessage` → `triggerBotResponse`),
 * so the test view is a faithful mirror of what customers get — including the
 * DeepSeek turn preprocessing that answers greetings / small talk directly,
 * offers, and offer cards. But this path deliberately:
 *   • persists NOTHING (no conversation/message/contact rows),
 *   • bills NO credits (no ledger / usage-DO writes), and
 *   • NEVER escalates — even when the intent engine flags `should_escalate`, there
 *     is no live agent to route to here, so we just render the model's reply.
 *
 * Auth is the platform-wide server-to-server `RC_API_KEY`, checked by the caller
 * in `src/index.ts` before this handler runs.
 */
export async function handleAiAnswer(request: Request, env: Env): Promise<Response> {
	let body: AiAnswerRequest | null = null;
	try {
		body = (await request.json()) as AiAnswerRequest;
	} catch {
		return Response.json({ error: 'Invalid JSON body' }, { status: 400 });
	}

	const teamId = typeof body?.teamId === 'string' ? body.teamId.trim() : '';
	const message = typeof body?.message === 'string' ? body.message.trim() : '';
	if (!teamId || !message) {
		return Response.json({ error: 'teamId and message are required' }, { status: 400 });
	}

	const apiKey = env.GEMINI_API_KEY ?? env.GEMINI_KEY;
	if (!apiKey) {
		return Response.json({ error: 'AI is not configured' }, { status: 503 });
	}

	const supabase = createSupabaseClient(env);

	// Map the incoming history into the shape generateAnswer expects. Anything
	// not explicitly from the customer is treated as the assistant/bot side.
	const history: Pick<MessageRecord, 'content' | 'sender_type'>[] = (Array.isArray(body?.history) ? body!.history : [])
		.filter((h): h is AiAnswerHistoryEntry => !!h && typeof h.content === 'string' && h.content.trim() !== '')
		.slice(-10)
		.map((h) => ({
			content: String(h.content),
			sender_type: h.role === 'user' ? MESSAGE_SENDER_TYPE.USER : MESSAGE_SENDER_TYPE.BOT,
		}));

	// Team config + allowed content types drive the intent engine's prompt, so we
	// need them before preprocessing (unlike the raw-message retrieval this path
	// used to do). Fetched in parallel.
	const [fetchedTeamConfig, allowedContentTypes] = await Promise.all([
		getTeamConfigFromMetadataDO(env, teamId).catch(() => null),
		getAllowedContentTypesFromMetadataDO(env, teamId).catch(() => [] as string[]),
	]);

	// The AI Agent page's preview is the owner testing their own AI, so there is
	// no customer to ask for details. A missing config reads as "collection OFF"
	// everywhere downstream (ask guard + prompt section), which is exactly that.
	// Only the dashboard's test-chat route sets the flag (server-to-server,
	// RC_API_KEY) — other callers of this endpoint keep the business's setting.
	const teamConfig =
		body?.skipDataCollection === true && fetchedTeamConfig ? { ...fetchedTeamConfig, data_collection_config: null } : fetchedTeamConfig;

	// ── Intent engine (DeepSeek) ──────────────────────────────────────────────
	// Mirrors ChatRoom.handleUnassignedCustomerMessage: classify the turn first
	// so greetings / pleasantries / offensive / irrelevant messages get a direct,
	// knowledge-free reply, and real questions get a rewritten query + content
	// type for retrieval. Missing key / timeout / dev-mode → turn is null and we
	// fall back to plain RAG on the raw message (unchanged behaviour).
	const deepSeekApiKey = env.DEEPSEEK_API_KEY;
	let turn: ConversationTurnResult | null = null;
	if (typeof deepSeekApiKey === 'string' && deepSeekApiKey.trim() !== '') {
		// Abort the DeepSeek call on timeout (not just ignore it) so a slow request
		// is actually cancelled instead of running on and billing tokens no one
		// reads — the abort surfaces as the same catch → null RAG fallback.
		const intentAbort = new AbortController();
		const intentTimeout = setTimeout(() => intentAbort.abort(new Error('Intent Engine Timeout')), 10 * 1000);
		try {
			turn = await preprocessConversationTurn(
				env,
				deepSeekApiKey,
				{
					currentMessage: message,
					// Test chat is stateless — no persisted summary; history is passed to
					// generateAnswer instead, exactly as the live path does on turn 1.
					conversationSummary: '',
					botName: teamConfig?.name,
					businessDescription: teamConfig?.description,
					// business_industry is jsonb {key, displayName, customLabel?}; the intent
					// engine wants a plain string (customLabel for the "Others" option).
					businessIndustry: resolveBusinessIndustryLabel(teamConfig?.business_industry),
					allowedContentTypes,
					questionEnrichPromptOverride: teamConfig?.question_enrich_prompt,
				},
				intentAbort.signal,
			);
		} catch (error) {
			log.error('intent_preprocessing_failed_or_timed_out_falling_back_rag', { error });
			turn = null;
		} finally {
			clearTimeout(intentTimeout);
		}
	} else {
		log.warn('deepseek_api_key_missing_skipping_intent_engine_falling_back');
	}

	// Greeting / offensive / irrelevant turns carry a ready-made reply and need no
	// knowledge lookup — this is what makes a bare "Hi" respond naturally instead
	// of "couldn't find information". Test chat never escalates, so we ignore
	// `should_escalate` and simply return the text.
	//
	// Data-collection guard (mirrors ChatRoom.handleUnassignedCustomerMessage):
	// the intent engine knows nothing about data collection, so its canned
	// greeting reply would skip the "collect up front" ask. While an ask is
	// pending, those turns fall through to the answer engine instead. This
	// route is stateless (no contact record), so `known` is null and any
	// enabled field counts as still missing — the prompt tells the model to
	// treat details already given in the history as collected.
	const dataCollectionAskPending =
		turn !== null && deferToDataCollectionAsk(turn.type) && needsDataCollectionAsk(teamConfig?.data_collection_config, null);
	if (turn && turn.type !== 'enriched' && turn.response && !dataCollectionAskPending) {
		return Response.json({ reply: turn.response, usedKnowledge: false, model: turn.model ?? null });
	}

	// ── Answer generation ─────────────────────────────────────────────────────
	// The SAME shared engine the live widget uses (`generateChatAnswer`):
	// retrieval, R2 image-URL resolution, plan gating, offers, and
	// `generateAnswer`. This route only omits the DO's side effects — it
	// persists nothing, bills no credits, and never touches a WebSocket.
	try {
		const answer = await generateChatAnswer({ env, supabase, apiKey, teamId, message, turn, history, teamConfig });
		const reply = answer.text && answer.text.trim() ? answer.text : "I'm connecting you with our team. They'll follow up shortly.";
		return Response.json({ reply, usedKnowledge: answer.usedKnowledge, model: answer.model });
	} catch (error) {
		log.error('generate_answer_failed', { error });
		return Response.json(
			{ reply: 'Sorry, I hit a snag generating a reply just now. Please try again in a moment.', usedKnowledge: false },
			{ status: 200 },
		);
	}
}
