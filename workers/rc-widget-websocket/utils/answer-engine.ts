import type { SupabaseClient } from '@supabase/supabase-js';

import { MESSAGE_SENDER_TYPE, PLAN_PERMISSION_CODES } from '../lib/constants/chat-room.constants';
import type { GroupedTeamWithPlanLimit } from '../lib/types/chat-room.types';
import type { ConversationTurnResult } from '../lib/types/escalation-detector.types';
import type { MessageRecord } from '../lib/types/supabase.types';
import { runExternalApiTurn, type ExternalApiTurnResult } from './external-api';
import type { CallLog, ExternalApiFlowState } from './external-api-request';
import { generateAnswer, type GenerateAnswerResult } from './gemini/gemini-answer';
import type { KnownCustomerDetails } from './gemini/gemini-templates';
import { resolveStoredImageUrl } from './image-url';
import { groundingMode, verifyGrounding } from './grounding';
import { KnowledgeChunk, gateChunksForPlan } from './knowledge';
import { retrieveKnowledgeChunks } from './retrieval';
import { applyShowImage, chunksPickedByModel, enforceImageLinkOwnership, imageSuppressionReason, titleMatchedImageChunks } from './rich-media';
import { assessSufficiency, hasNoInfoDisclaimer, sufficiencyDirective, type SufficiencyStatus } from './sufficiency';
import { withBusinessProfile } from './business-profile';
import { getActiveCtasForTeam, getActiveOffersForTeam, type TeamCta } from './supabase';
import { createLogger } from './logger';
import { contactCaptureMode } from './contact-tools';
import { knowledgeToolMode, mustSearchFirst } from './knowledge-tool';

const log = createLogger('answer_engine');

/** The team fields generateAnswer needs — the subset both callers supply. */
type AnswerTeam = Pick<
	GroupedTeamWithPlanLimit,
	| 'name'
	| 'fallback_response'
	| 'description'
	| 'custom_instructions'
	| 'industry'
	| 'business_industry'
	| 'agent_runtime_config'
	| 'agent_behaviour_config'
	| 'agent_display_name'
	| 'data_collection_config'
>;

/** Hardcoded fallback used when team metadata is missing. */
const DEFAULT_TEAM: AnswerTeam = {
	name: 'Customer Support',
	description: null,
	fallback_response: null,
	industry: null,
	business_industry: null,
	custom_instructions: null,
	agent_runtime_config: null,
	agent_behaviour_config: null,
	agent_display_name: null,
	data_collection_config: null,
};

/**
 * What the shared engine returns: the generated answer plus the two facts a
 * caller needs to decide whether the turn was actually answered.
 *
 * The widget DO uses them for the owner's "When No Information is Available →
 * Create a ticket" choice (utils/fallback-mode.ts). They are reported, never
 * acted on here — this engine stays side-effect free.
 */
export type ChatAnswerResult = GenerateAnswerResult & {
	/** Retrieval verdict for this turn (utils/sufficiency.ts). */
	sufficiency: SufficiencyStatus;
	/**
	 * Whether the turn carried a question at all. False for a greeting or a
	 * bare contact-details reply, which score badly against any knowledge base
	 * without anything having gone wrong.
	 */
	hasQuestion: boolean;
	/**
	 * What happened with the business's External API this turn: the request
	 * state to store for the next turn, the call log, and the calls made (for
	 * diagnostics). Null when the caller did not opt in to stateful handling.
	 */
	externalApi: ExternalApiTurnResult | null;
};

/**
 * Stateful External API handling for a live conversation. The engine stays
 * free of persistence: the caller hands in what it stored and stores what
 * comes back (`ChatAnswerResult.externalApi`). The one exception is
 * `persistState`, which marks an action as in flight BEFORE it is sent.
 */
export type ExternalApiSession = {
	conversationId: string;
	state: ExternalApiFlowState | null;
	callLog: CallLog;
	persistState: (state: ExternalApiFlowState | null) => Promise<void>;
};

export type GenerateChatAnswerParams = {
	env: Env;
	supabase: SupabaseClient;
	/** Gemini API key (GEMINI_API_KEY ?? GEMINI_KEY), resolved by the caller. */
	apiKey: string;
	teamId: string;
	/** Raw customer message — the fallback query when the turn carries no rewrite. */
	message: string;
	/** Intent-engine turn (rewritten query, content type, running summary), or null for plain RAG. */
	turn: ConversationTurnResult | null;
	/**
	 * Conversation history handed to the model. Its source differs per caller —
	 * the live widget passes merged Durable-Object history, the stateless test
	 * route passes the request payload — so it stays a caller responsibility.
	 */
	history: Pick<MessageRecord, 'content' | 'sender_type'>[];
	/** Team config; drives the plan gate + business context. Both callers already load it. */
	teamConfig: GroupedTeamWithPlanLimit | null;
	/**
	 * Contact details already on the conversation's contact record — feeds the
	 * data-collection prompt so the AI only asks for what's still missing. The
	 * live widget passes the conversation contact; the stateless test route
	 * passes null (it has no conversation).
	 */
	known?: KnownCustomerDetails | null;
	/**
	 * The live widget's External API session. Without one (the stateless test
	 * route, draft replies) lookups still run but actions are only previewed —
	 * nothing is ever submitted to an external system from a stateless path.
	 */
	externalApi?: ExternalApiSession | null;
};

/**
 * Single source of truth for AI answer generation, shared by the live widget
 * (ChatRoom Durable Object → `triggerBotResponse`) and the stateless
 * `/ai/answer` test route.
 *
 * Given a (classified) customer turn it fetches live external-API context +
 * active offers + knowledge chunks in parallel, resolves stored R2 image keys
 * to browser-usable URLs, gates premium rich media by plan, and calls
 * `generateAnswer`.
 *
 * It is deliberately SIDE-EFFECT FREE — no persistence, credit metering, or
 * WebSocket delivery. Those belong to the caller: the DO saves the reply, bills
 * a credit, and broadcasts around this call; the test route does none of it.
 */
export async function generateChatAnswer({
	env,
	supabase,
	apiKey,
	teamId,
	message,
	turn,
	history,
	teamConfig,
	known = null,
	externalApi = null,
}: GenerateChatAnswerParams): Promise<ChatAnswerResult> {
	const searchQuery = turn?.rewritten_question ?? message;

	// Knowledge/offer images are stored as host-independent R2 object keys;
	// prepend the public bucket host (R2_PUBLIC_URL) to resolve them. Absolute
	// URLs embedded in user files are left untouched by resolveStoredImageUrl.
	const knowledgeImageBase = env.R2_PUBLIC_URL || null;

	// Premium-only rich content (images, CTAs, offers/upsells) is gated by the
	// `ai_image_responses_enabled` plan permission. Default OFF when absent.
	const imageEnabled = teamConfig?.permissions?.[PLAN_PERMISSION_CODES.AI_IMAGE_RESPONSES_ENABLED]?.plan_limit === 'true';
	const team: AnswerTeam = teamConfig ?? DEFAULT_TEAM;

	// Live external-API lookup + active offers + CTA buttons run in parallel
	// with retrieval.
	// The planner reads the customer's own words plus the conversation, not the
	// retrieval rewrite — an order number or a date must reach it verbatim.
	const plannerContext = [
		turn?.updated_summary ? `Summary: ${turn.updated_summary}` : null,
		...history.slice(-10).map((entry) => `${entry.sender_type === MESSAGE_SENDER_TYPE.USER ? 'Customer' : 'Assistant'}: ${entry.content}`),
	]
		.filter(Boolean)
		.join('\n');
	const externalPromise = runExternalApiTurn({
		env,
		apiKey,
		teamId,
		message,
		context: plannerContext,
		known: known ? { name: known.name ?? null, email: known.email ?? null, phone: known.phone ?? null } : null,
		conversationId: externalApi?.conversationId ?? null,
		state: externalApi?.state ?? null,
		callLog: externalApi?.callLog ?? [],
		allowActions: externalApi !== null,
		persistState: externalApi?.persistState,
	});
	const offersPromise = getActiveOffersForTeam(supabase, teamId).catch(() => []);
	// Standalone CTA buttons (KB → CTAs tab) are plain text action links, not
	// premium rich media — deliberately NOT behind the ai_image_responses_enabled
	// plan gate (matching the retired dashboard engine).
	const ctasPromise = getActiveCtasForTeam(supabase, teamId).catch(() => [] as TeamCta[]);

	// Retrieval. Qdrant vector search when enabled (RETRIEVAL_MODE=qdrant + a
	// configured cluster), else the legacy whole-KB dump — see `retrieval.ts`.
	//
	// Why the fallback exists: the turn's content_type is a single label guessed
	// by a small model, so it is regularly wrong, and a wrong label used as a
	// HARD filter makes the right chunks unreachable. The whole-KB path treats
	// the label as an ordering HINT only (its chunks lead, the rest of the
	// approved KB follows). The Qdrant path replaces that blunt dump with real
	// semantic retrieval + a small, high-precision cap; if it's off or returns
	// nothing, we degrade to the dump rather than regress.
	const retrieval = await retrieveKnowledgeChunks({
		env,
		supabase,
		apiKey,
		teamId,
		searchQuery,
		contentType: turn?.content_type ?? null,
		kvEmbeddingCache: env.EMBEDDING_CACHE,
	});
	let chunks: KnowledgeChunk[] = retrieval.chunks;
	log.info('knowledge_retrieved', {
		teamId,
		mode: retrieval.mode,
		topScore: retrieval.topScore,
		chunkCount: chunks.length,
		sourcesSearched: retrieval.sourcesSearched,
	});

	// Resolve chunk image keys, then gate premium media by plan.
	chunks = chunks.map((chunk) => ({
		...chunk,
		image_url: resolveStoredImageUrl(chunk.image_url, knowledgeImageBase) ?? undefined,
	}));
	chunks = gateChunksForPlan(chunks, imageEnabled);

	const external = await externalPromise;
	// Stored now, not after generation: if generating the reply fails, an action
	// that already ran must not be left looking "in flight" or still awaiting a
	// yes — the next turn has to see what really happened.
	if (externalApi) {
		await externalApi.persistState(external.state).catch((error) => log.error('external_api_state_persist_failed', { teamId, error }));
	}
	const liveData = external.liveData;
	const externalAction = external.directive;

	// Offers/upsells are premium-only; resolve their image keys too so the offer
	// cards render an image instead of a broken relative path. There is no owner
	// upsell on/off toggle: every active, in-schedule offer/upsell is surfaced,
	// gated only by the plan (imageEnabled). An empty list simply surfaces none.
	const activeOffers = await offersPromise;
	const offers = imageEnabled
		? activeOffers.map((offer) => ({ ...offer, imageUrl: resolveStoredImageUrl(offer.imageUrl, knowledgeImageBase) }))
		: [];

	const ctas = await ctasPromise;

	// Sufficiency gate (spec §8): decide whether we actually found an answer
	// BEFORE generating, and steer the model on partial/insufficient turns.
	const sufficiency = assessSufficiency({
		chunks,
		topScore: retrieval.topScore,
		scored: retrieval.mode !== 'whole_kb',
		hasLiveData: Boolean(liveData || externalAction),
		hasOffers: offers.length > 0,
		hasCtas: ctas.length > 0,
	});
	// The sufficiency directive is an answer to "did retrieval find what was
	// asked for?" — so it only applies when something was asked. A turn that
	// reaches here without a question (a greeting, or a contact-details reply
	// handed over by the data-collection guard) will ALWAYS score badly: there
	// is nothing in a knowledge base that matches "Hello" or an email address.
	// Letting the directive fire there tells the model to announce it doesn't
	// have information the customer never asked for, which is how a captured
	// lead gets answered with "I don't have that specific information on hand."
	const hasQuestionToAnswer = !turn || turn.type === 'enriched' || Boolean(turn.rewritten_question?.trim());
	// An External API directive owns this turn's reply (ask for an order
	// number, confirm a booking, report its outcome); the knowledge-base
	// sufficiency verdict must not tell the model to say "I don't know" over it.
	const guidance = hasQuestionToAnswer && !externalAction ? sufficiencyDirective(sufficiency.status) : null;

	// The business's own description rides along as the last knowledge line
	// (utils/business-profile.ts) — AFTER the sufficiency gate, which judges
	// what retrieval found, and never into an empty context. Only on a ranked
	// retrieval: the whole-KB dump is already everything the business has.
	if (retrieval.mode !== 'whole_kb') {
		chunks = withBusinessProfile(chunks, team.description);
	}

	// KNOWLEDGE_TOOL=tools: the model may search again with its own wording
	// (utils/knowledge-tool.ts). Only on a ranked retrieval — the whole-KB dump
	// already holds everything there is to search. Passages the prompt already
	// carries are left out, so a repeat search can only add something new.
	const shownPassages = new Set(chunks.map((chunk) => (chunk.content ?? '').replace(/\s+/g, ' ').trim()));
	const knowledge =
		knowledgeToolMode(env) === 'tools' && retrieval.mode !== 'whole_kb'
			? {
					forceFirst: mustSearchFirst(sufficiency.status, hasQuestionToAnswer && !externalAction),
					search: async (query: string): Promise<string[]> => {
						const found = await retrieveKnowledgeChunks({
							env,
							supabase,
							apiKey,
							teamId,
							searchQuery: query,
							contentType: null,
							kvEmbeddingCache: env.EMBEDDING_CACHE,
						});
						return found.chunks.map((chunk) => (chunk.content ?? '').replace(/\s+/g, ' ').trim()).filter((text) => text !== '' && !shownPassages.has(text));
					},
				}
			: null;

	const generateStart = Date.now();
	const answer = await generateAnswer(
		apiKey,
		searchQuery,
		chunks,
		team,
		history,
		turn?.updated_summary ?? null,
		imageEnabled,
		liveData,
		offers,
		known,
		ctas,
		guidance,
		externalAction,
		contactCaptureMode(env),
		knowledge,
	);
	const generateMs = Date.now() - generateStart;

	// The Evidence rules forbid "I don't have information about X" on a reply
	// that goes on to answer. The model's own no_answer report says whether it
	// answered; a disclaimer on an answered turn is the rule being broken, and
	// this count is what the prompt is tuned against.
	if (answer.noAnswer === false && hasNoInfoDisclaimer(answer.text)) {
		log.warn('disclaimer_contradiction', { teamId, sufficiency: sufficiency.status, topScore: retrieval.topScore, imageLines: answer.imageLines });
	}

	// Safety net: if the model pasted a CTA target as a raw URL or markdown link
	// instead of the button markup, rewrite it so the widget renders a button.
	let finalAnswer = ctas.length > 0 ? { ...answer, text: enforceCtaButtons(answer.text, ctas) } : answer;

	// Rich media is decided by the model in free prose, which makes it a coin
	// flip on identical questions — so the two rules the customer actually feels
	// are settled here instead of asked for in the prompt. Premium-only: on other
	// plans gateChunksForPlan already stripped every image_url, so there is
	// nothing to link and nothing to restore.
	if (imageEnabled) {
		// Unwrap first, then backfill: an image the model linked to someone else's
		// URL becomes a plain image, and only a reply that ends up with NO image at
		// all gets one appended.
		const links = enforceImageLinkOwnership(finalAnswer.text, chunks);
		for (const link of links.unwrapped) {
			log.warn('image_link_unwrapped', { teamId, ...link });
		}
		// Retrieval decides whether a picture is shown — except on a non-answer,
		// the unranked whole-KB dump, a sign-off, or a turn with no question.
		const suppression = imageSuppressionReason({
			noAnswer: finalAnswer.noAnswer,
			wholeKb: retrieval.mode === 'whole_kb',
			message,
			hasQuestionToAnswer,
		});
		if (suppression && chunks.some((chunk) => chunk.image_url)) {
			log.info('image_suppressed', { teamId, reason: suppression });
		}
		// Only a picture the model picked may be shown: it reports which numbered
		// picture lines show what its answer is about (image_lines). Retrieval
		// scores cannot say that, and neither can "which lines did you use" — an
		// image row's text twin is usually the line the facts came from
		// (see applyShowImage).
		const modelPicked = chunksPickedByModel(chunks, finalAnswer.imageLines);
		// The model's pick is not stable on identical questions, so a picture whose
		// own title the customer just asked about is shown too (rich-media.ts
		// titleMatchedImageChunks). The model's picks keep the lead.
		const titleMatched = titleMatchedImageChunks(chunks, message).filter((chunk) => !modelPicked.includes(chunk));
		const pickedChunks = [...modelPicked, ...titleMatched];
		if (!suppression && titleMatched.length > 0 && !modelPicked.some((chunk) => chunk.image_url)) {
			log.info('image_title_matched', { teamId, chunkIds: titleMatched.map((chunk) => chunk.id), imageLines: finalAnswer.imageLines });
		}
		if (!suppression && chunks.some((chunk) => chunk.image_url) && !pickedChunks.some((chunk) => chunk.image_url)) {
			log.info('image_not_picked_by_model', { teamId, imageLines: finalAnswer.imageLines });
		}
		const media = applyShowImage(links.text, pickedChunks, suppression !== null);
		if (media.appended) {
			log.info('image_attached_from_retrieval', { teamId, ...media.appended });
		}
		if (media.text !== finalAnswer.text) {
			finalAnswer = { ...finalAnswer, text: media.text };
		}
	}

	// Grounding verification (spec §10) — config-gated, fail-open. 'log' records
	// the verdict; 'enforce' swaps an ungrounded reply for the team's fallback.
	const gMode = groundingMode(env);
	let grounded: boolean | null = null;
	// The verifier judges the reply against the knowledge chunks only. A turn
	// driven by the business's live system (an order status, a booking
	// reference, "please confirm these details") is grounded in THAT, and
	// swapping it for the generic fallback would hide a real outcome — so it is
	// not checked here.
	if (gMode !== 'off' && !liveData && !externalAction) {
		const verdict = await verifyGrounding(apiKey, finalAnswer.text, chunks);
		grounded = verdict.grounded;
		if (!verdict.grounded) {
			log.warn('ungrounded_reply', { teamId, unsupportedClaims: verdict.unsupportedClaims });
			const fallback = team.fallback_response?.trim();
			if (gMode === 'enforce' && fallback) {
				// The customer now has the owner's generic fallback line in place of
				// the model's reply, so whatever the model reported about answering
				// no longer describes what was sent: this turn answered nothing.
				finalAnswer = { ...finalAnswer, text: fallback, noAnswer: true };
			}
		}
	}

	// Per-turn retrieval telemetry (spec §14).
	log.info('turn_telemetry', {
		teamId,
		intent: turn?.type ?? null,
		// What retrieval actually searched on: the intent engine's rewrite when it
		// produced one, else the raw message. Compare the two to see whether a
		// "no information" answer came from a weak rewrite or from the answer model.
		searchQuery,
		rewrittenQuestion: turn?.rewritten_question ?? null,
		contentType: turn?.content_type ?? null,
		topicChanged: turn?.topic_changed ?? null,
		entities: turn?.entities ?? null,
		retrievalMode: retrieval.mode,
		sourcesSearched: retrieval.sourcesSearched,
		topScore: retrieval.topScore,
		chunksUsed: chunks.length,
		sufficiency: sufficiency.status,
		sufficiencyReason: sufficiency.reason,
		// False when the turn carried no question, so the sufficiency directive
		// was withheld — distinguishes "retrieval was weak and we said so" from
		// "retrieval was weak but there was nothing to answer".
		sufficiencyApplied: hasQuestionToAnswer,
		grounded,
		generateMs,
	});

	return { ...finalAnswer, sufficiency: sufficiency.status, hasQuestion: hasQuestionToAnswer, externalApi: externalApi ? external : null };
}

/** Escape a string for literal use inside a RegExp. */
function escapeRegExp(value: string): string {
	return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Rewrite raw CTA URLs the model pasted as visible text (or markdown links)
 * into the widget's [[cta:Label|URL]] button markup. Replies already carrying
 * the proper markup for a button are left untouched.
 */
export function enforceCtaButtons(text: string, ctas: TeamCta[]): string {
	let out = text;
	for (const cta of ctas) {
		if (!cta.url || !cta.label) continue;
		const markup = `[[cta:${cta.label}|${cta.url}]]`;
		if (out.includes(markup)) continue;
		if (!out.includes(cta.url)) continue;
		// Markdown link first ([text](url)), then any remaining bare URL.
		const mdLink = new RegExp(`\\[([^\\]]*)\\]\\(${escapeRegExp(cta.url)}\\)`, 'g');
		out = out.replace(mdLink, markup);
		if (!out.includes(markup)) {
			out = out.split(cta.url).join(markup);
		}
	}
	return out;
}

