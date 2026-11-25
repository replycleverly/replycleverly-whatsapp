import { GoogleGenAI } from '@google/genai';
import { GEMINI_CONFIG } from './gemini';
import { buildGeminiContextualSystemPrompt, buildGeminiUserMessage } from './gemini-prompts';
import type { KnownCustomerDetails } from './gemini-templates';
import { sanitizeCollectedCustomFields, sanitizeExtractedContactDetails, type ExtractedContactDetails } from '../contact-capture';
import {
	CONTACT_TOOL_NAME,
	buildContactTool,
	contactCalls,
	contactFromFunctionCalls,
	type CapturedByTool,
	type ContactCaptureMode,
} from '../contact-tools';
import {
	KNOWLEDGE_TOOL_NAME,
	MAX_KNOWLEDGE_SEARCHES,
	buildKnowledgeTool,
	knowledgeCalls,
	knowledgeResponse,
	queryKey,
	queryOfCall,
	skippedResponse,
} from '../knowledge-tool';
import type { GroupedTeamWithPlanLimit } from '../../lib/types/chat-room.types';
import type { KnowledgeChunk } from '../knowledge';
import { chunksInPromptOrder } from '../rich-media.ts';
import type { TeamCta, TeamOffer } from '../supabase';
import type { MessageRecord } from '../../lib/types/supabase.types';
import { createLogger } from '../logger';
import { stripEmDashes } from '../text-style';

const log = createLogger('gemini_answer');

/** Render active offers into a compact prompt block the model may surface. */
function formatOffersForPrompt(offers: TeamOffer[]): string {
	return offers
		.map((o, index) => {
			const kind = o.type === 'offer' ? 'OFFER' : 'UPSELL';
			const bits = [`[${kind}] ${o.title}`];
			if (o.heading) bits.push(`Heading: ${o.heading}`);
			if (o.subheading) bits.push(`Sub-heading: ${o.subheading}`);
			if (o.price) bits.push(`Price: ${o.price}`);
			if (o.endDate) bits.push(`Valid until: ${o.endDate}`);
			if (o.description) bits.push(o.description);
			if (o.terms) bits.push(`Terms: ${o.terms}`);
			if (o.imageUrl) bits.push(`ImageURL: ${o.imageUrl}`);
			if (o.ctaLabel && o.ctaUrl) bits.push(`Button: ${o.ctaLabel} → ${o.ctaUrl}`);
			return `- ${index + 1}. ${bits.join(' | ')}`;
		})
		.join('\n');
}

/**
 * Render standalone CTA buttons into a compact prompt block. The `|` and `]`
 * are markup delimiters for [[cta:Label|URL]], so they're stripped from labels.
 */
function formatCtasForPrompt(ctas: TeamCta[]): string {
	return ctas
		.map((cta) => {
			const label = cta.label
				.replace(/[|[\]]/g, ' ')
				.replace(/\s+/g, ' ')
				.trim();
			const hint = cta.contextHint ? ` (Offer when: ${cta.contextHint})` : '';
			return `- ${label} → ${cta.url}${hint}`;
		})
		.join('\n');
}

const DEFAULT_TEMPERATURE = 0.7;
const DEFAULT_TOP_P = 0.9;
const DEFAULT_TOP_K = 40;
const MAX_OUTPUT_TOKENS = 1000; // 1000 tokens is approximately 750 words

/**
 * KNOWLEDGE_TOOL=tools: lets the answer model search the knowledge base again
 * with its own wording (utils/knowledge-tool.ts). `search` returns passage text
 * only, already without what the first retrieval handed over.
 */
export type KnowledgeSearch = {
	search: (query: string) => Promise<string[]>;
	/** The first retrieval was weak: the model must call search_knowledge before it may reply. */
	forceFirst?: boolean;
};

export type AnswerTokenUsage = {
	inputTokens: number;
	outputTokens: number;
	thinkingTokens: number;
};

export type GenerateAnswerResult = {
	text: string;
	usedKnowledge: boolean;
	/** Model id that produced the answer — recorded in the credit ledger. */
	model: string;
	/** Token usage of the generation call (zeros for fallback text). */
	usage: AnswerTokenUsage;
	/** Contact details the answer model extracted from the customer's message —
	 *  the fallback capture used when the intent engine did not extract them. */
	collectedContact?: ExtractedContactDetails | null;
	/** Answers to the team's custom data-collection fields, keyed by field key.
	 *  The answer model is the ONLY extractor for these — the intent engine's
	 *  schema covers name/email/phone alone. */
	collectedCustomFields?: Record<string, string> | null;
	/**
	 * The model's own report (`no_answer` in the response schema) that this reply
	 * does NOT answer the customer's question — the signal behind the owner's
	 * "When No Information is Available → Create a ticket" choice.
	 *
	 * `null` means the model did not report one (an unparsable or empty
	 * generation): unknown, never "answered". Callers fall back to the
	 * deterministic sufficiency verdict — see utils/fallback-mode.ts.
	 */
	noAnswer: boolean | null;
	/**
	 * The numbered knowledge lines whose PICTURE the model says shows what its
	 * answer is about (`image_lines`; utils/rich-media.ts `chunksPickedByModel`).
	 * Only asked for on premium turns, where it decides whether a picture is
	 * shown. `null` means the model did not report — unknown, never "none".
	 */
	imageLines: number[] | null;
};

/** The reply text of a response, read from its parts (thoughts excluded). */
function textOfResponse(response: { candidates?: { content?: { parts?: { text?: string; thought?: boolean }[] } }[] }): string | undefined {
	const parts = response.candidates?.[0]?.content?.parts ?? [];
	const text = parts
		.filter((part) => typeof part.text === 'string' && !part.thought)
		.map((part) => part.text)
		.join('');
	return text || undefined;
}

export async function generateAnswer(
	apiKey: string,
	customerMessage: string,
	chunks: KnowledgeChunk[],
	team: Pick<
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
	>,
	history: Pick<MessageRecord, 'content' | 'sender_type'>[],
	updatedSummary: string | null,
	imageEnabled: boolean,
	/** Live external-API context — ranked above the knowledge chunks. */
	liveData: string | null = null,
	/** Active Upsell/Offers the model may surface when contextually relevant. */
	offers: TeamOffer[] = [],
	/** Contact details already on file — drives the never-re-ask guard. */
	known: KnownCustomerDetails | null = null,
	/** Standalone action buttons (KB → CTAs tab) the model may append. */
	ctas: TeamCta[] = [],
	/** Sufficiency-gate directive (spec §8) injected into the prompt; null = none. */
	guidance: string | null = null,
	/**
	 * What this reply must do about an External API request (ask for missing
	 * details, confirm, report the outcome) — utils/external-api.ts. Counts as
	 * context: "what is your order number?" is an answer even with no knowledge.
	 */
	externalAction: string | null = null,
	/**
	 * CONTACT_CAPTURE: `json` (default) reads the customer's details from two
	 * fields of the JSON answer; `tools` has the model call save_contact_details
	 * instead (utils/contact-tools.ts).
	 */
	contactMode: ContactCaptureMode = 'json',
	/** KNOWLEDGE_TOOL: null = off (the default). */
	knowledgeSearch: KnowledgeSearch | null = null,
): Promise<GenerateAnswerResult> {
	log.info('answer_context_assembled', {
		chunks: chunks.length,
		hasLiveData: Boolean(liveData),
		hasExternalAction: Boolean(externalAction),
		offers: offers.length,
		ctas: ctas.length,
	});
	// A relevant action button alone is answerable context ("You can book right
	// here"), so CTAs count toward hasContext just like offers do.
	const hasContext = chunks.length > 0 || Boolean(liveData) || Boolean(externalAction) || offers.length > 0 || ctas.length > 0;
	const contactAsTool = contactMode === 'tools';
	const knowledgeAsTool = knowledgeSearch !== null;
	const asTool = contactAsTool || knowledgeAsTool;
	const {
		prompt: systemInstruction,
		responseMimeType,
		schema,
		customFieldKeys,
		customFields,
	} = buildGeminiContextualSystemPrompt(team, imageEnabled, hasContext, known, contactAsTool, knowledgeAsTool);
	log.info('system_instruction', { systemInstruction });
	// Numbered after blanks are dropped (chunksInPromptOrder), so the numbers the
	// model reports in `image_lines` index the same list the caller resolves them on.
	const knowledge = chunksInPromptOrder(chunks)
		.map((chunk) => [chunk.content ?? '', chunk.image_url ?? '', chunk.cta_url ?? ''])
		.map((chunk, index) => {
			const textStr = `- ${index + 1}. ${chunk[0].trim()}`;
			const imgStr = chunk[1] ? ` | ImageURL: ${chunk[1]}` : '';
			// An image whose own row has no CTA says so out loud. Left implicit, a
			// bare `ImageURL` on one line and a `CTA URL` on another read as two
			// properties of "the knowledge I am answering from", and the model pairs
			// them — linking a picture the tenant never linked to a page they never
			// chose. enforceImageLinkOwnership is the guarantee; this is the hint.
			const ctaStr = chunk[2] ? ` | CTA URL: ${chunk[2]}` : chunk[1] ? ' | CTA URL: none (this image must NOT be linked)' : '';
			return `${textStr}${imgStr}${ctaStr}`;
		})
		.join('\n');
	const offersText = offers.length > 0 ? formatOffersForPrompt(offers) : null;
	const ctasText = ctas.length > 0 ? formatCtasForPrompt(ctas) : null;
	const userMessage = buildGeminiUserMessage({
		customerMessage,
		history,
		updatedSummary,
		knowledge,
		liveData,
		offers: offersText,
		ctas: ctasText,
		guidance,
		externalAction,
	});
	log.info('user_message', { userMessage });
	// Generation tuning: temperature (ai_temp) comes from the wizard's Creativity
	// slider in agent_behaviour_config; topP/topK/maxOutputTokens are admin-set in
	// agent_runtime_config.
	const rt = team.agent_runtime_config;
	const behaviour = team.agent_behaviour_config;
	const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);
	const temperature = num(behaviour?.ai_temp) ?? DEFAULT_TEMPERATURE;
	const topP = num(rt?.topP) ?? DEFAULT_TOP_P;
	const topK = num(rt?.topK) ?? DEFAULT_TOP_K;
	const maxOutputTokens = num(rt?.maxOutputTokens) ?? MAX_OUTPUT_TOKENS;
	log.info('generation_config_resolved', { temperature, topP, topK, maxOutputTokens });
	const ai = new GoogleGenAI({ apiKey });
	const baseConfig = {
		systemInstruction: systemInstruction.trim(),
		temperature,
		topP, // Consider top 90% probability mass — much richer vocabulary
		topK, // Allow 40 candidate tokens — more natural word variety
		maxOutputTokens: Math.min(maxOutputTokens, 10 * 1000), // 10,000 tokens is approximately 7,500 words
		responseMimeType,
		responseSchema: schema,
	};
	const usageOf = (r: { usageMetadata?: { promptTokenCount?: number; candidatesTokenCount?: number; thoughtsTokenCount?: number } }) => ({
		inputTokens: r.usageMetadata?.promptTokenCount ?? 0,
		outputTokens: r.usageMetadata?.candidatesTokenCount ?? 0,
		thinkingTokens: r.usageMetadata?.thoughtsTokenCount ?? 0,
	});

	let result: Awaited<ReturnType<typeof ai.models.generateContent>>;
	let usage: AnswerTokenUsage;
	// What the model passed to save_contact_details, when CONTACT_CAPTURE=tools.
	let toolCaptured: CapturedByTool | null = null;
	// True once a search_knowledge call brought back passages: they count as
	// knowledge used even when the first retrieval found nothing.
	let searchedFound = false;
	if (!asTool) {
		result = await ai.models.generateContent({ model: GEMINI_CONFIG.GENERATION_MODEL, contents: userMessage, config: baseConfig });
		usage = usageOf(result);
	} else {
		// Declarations use the SDK's OpenAPI-subset shape; a cast is all its types need.
		const declarations = [...(contactAsTool ? [buildContactTool(customFields)] : []), ...(knowledgeAsTool ? [buildKnowledgeTool()] : [])];
		const tools = [{ functionDeclarations: declarations as never }];
		// Gemini refuses forced function calling (ANY) together with a JSON response
		// format (400 INVALID_ARGUMENT), so that round drops it: it only produces a
		// function call, and every later round carries the format again.
		const configWithoutFormat = { ...baseConfig, responseMimeType: undefined, responseSchema: undefined };
		const callConfig = (mode: 'AUTO' | 'NONE' | 'ANY') => ({
			...(mode === 'ANY' ? configWithoutFormat : baseConfig),
			tools,
			// ANY with one allowed name = "call this function now": the model cannot
			// reply in text on this round.
			toolConfig: { functionCallingConfig: { mode: mode as never, ...(mode === 'ANY' ? { allowedFunctionNames: [KNOWLEDGE_TOOL_NAME] } : {}) } },
		});
		const generate = (contents: unknown, mode: 'AUTO' | 'NONE' | 'ANY') =>
			ai.models.generateContent({ model: GEMINI_CONFIG.GENERATION_MODEL, contents: contents as never, config: callConfig(mode) });
		const searchKnowledge = knowledgeSearch?.search;
		const searched = new Set<string>();
		let searches = 0;
		const runSearch = async (call: { args?: Record<string, unknown> }): Promise<Record<string, unknown>> => {
			const query = queryOfCall(call);
			if (!query) return skippedResponse('empty_query');
			const key = queryKey(query);
			if (searched.has(key)) return skippedResponse('already_searched');
			if (!searchKnowledge || searches >= MAX_KNOWLEDGE_SEARCHES) return skippedResponse('limit_reached');
			searched.add(key);
			searches += 1;
			try {
				const passages = await searchKnowledge(query);
				if (passages.length > 0) searchedFound = true;
				log.info('knowledge_tool_called', { fn: 'generateAnswer', query, passages: passages.length, status: 'success' });
				return knowledgeResponse(passages);
			} catch (error) {
				log.warn('knowledge_tool_search_failed', { fn: 'generateAnswer', query, error });
				return skippedResponse('failed');
			}
		};
		try {
			let contents: unknown[] = [{ role: 'user', parts: [{ text: userMessage }] }];
			const forceSearch = knowledgeAsTool && knowledgeSearch?.forceFirst === true;
			if (forceSearch) log.info('knowledge_tool_forced', { fn: 'generateAnswer' });
			result = await generate(contents, forceSearch ? 'ANY' : 'AUTO');
			usage = usageOf(result);
			const contactMade: { name?: string; args?: Record<string, unknown> }[] = [];
			let followUps = 0;
			for (let round = 0; round < MAX_KNOWLEDGE_SEARCHES + 1; round++) {
				const calls = result.functionCalls ?? [];
				const contactNow = contactAsTool ? contactCalls(calls) : [];
				const searchNow = knowledgeAsTool ? knowledgeCalls(calls) : [];
				contactMade.push(...contactNow);
				// Read the text from the parts: the SDK's `text` getter warns when a
				// function call is among them, which is every turn on this path.
				const parts = result.candidates?.[0]?.content?.parts ?? [];
				const hasText = parts.some((part) => typeof part.text === 'string' && !part.thought && part.text.trim() !== '');
				const modelContent = result.candidates?.[0]?.content;
				// A search has no answer until its passages are handed back; a contact
				// call alone has none either when the model wrote no reply with it.
				const needsFollowUp = modelContent && (searchNow.length > 0 || (contactNow.length > 0 && !hasText));
				if (!needsFollowUp) break;
				// Every function call in the model's turn needs its own response.
				const responses: unknown[] = [];
				for (const call of calls) {
					const name = call.name ?? '';
					const response = name === KNOWLEDGE_TOOL_NAME ? await runSearch(call) : name === CONTACT_TOOL_NAME ? { saved: true } : { error: 'unknown function' };
					responses.push({ functionResponse: { name, response } });
				}
				// The model's own content goes back UNTOUCHED (thought signatures must
				// survive); the response schema stays so the reply is the same JSON the
				// rest of the pipeline expects.
				contents = [...contents, modelContent, { role: 'user', parts: responses }];
				const mayStillSearch = knowledgeAsTool && searches < MAX_KNOWLEDGE_SEARCHES && round < MAX_KNOWLEDGE_SEARCHES;
				result = await generate(contents, mayStillSearch ? 'AUTO' : 'NONE');
				const extra = usageOf(result);
				usage = {
					inputTokens: usage.inputTokens + extra.inputTokens,
					outputTokens: usage.outputTokens + extra.outputTokens,
					thinkingTokens: usage.thinkingTokens + extra.thinkingTokens,
				};
				followUps += 1;
			}
			if (contactMade.length > 0) {
				toolCaptured = contactFromFunctionCalls(contactMade);
				// Field NAMES only: the values are the customer's personal data.
				log.info('contact_tool_called', {
					fn: 'generateAnswer',
					fields: [...Object.keys(toolCaptured.contact ?? {}), ...Object.keys(toolCaptured.customFields ?? {})],
					followUpCall: followUps > 0,
					status: 'success',
				});
			}
			if (searches > 0) log.info('knowledge_tool_summary', { fn: 'generateAnswer', searches, found: searchedFound, followUps });
		} catch (error) {
			// The tool path must never cost a customer their answer: fall back to the
			// plain path, which is exactly what CONTACT_CAPTURE and KNOWLEDGE_TOOL
			// unset do.
			log.warn('tool_path_failed_using_plain', { fn: 'generateAnswer', error });
			return generateAnswer(
				apiKey,
				customerMessage,
				chunks,
				team,
				history,
				updatedSummary,
				imageEnabled,
				liveData,
				offers,
				known,
				ctas,
				guidance,
				externalAction,
				'json',
				null,
			);
		}
	}
	log.info('gemini_response_received', { result });
	const model = GEMINI_CONFIG.GENERATION_MODEL;
	const text = (asTool ? textOfResponse(result) : result.text)?.trim();
	if (typeof text !== 'string' || !text.trim()) {
		log.error('gemini_response_empty', { result, status: 'error' });
		const fallback = team.fallback_response?.trim();
		// noAnswer stays null rather than true: the generation failed, which is
		// not the same fact as "the knowledge base does not cover this", and the
		// caller's deterministic arm is the right judge of an empty retrieval.
		// A function call that already succeeded is not lost with the reply.
		const savedContact = toolCaptured ? sanitizeExtractedContactDetails(toolCaptured.contact) : undefined;
		const savedCustomFields = toolCaptured ? sanitizeCollectedCustomFields(toolCaptured.customFields, customFieldKeys) : undefined;
		if (fallback) {
			return {
				text: fallback,
				usedKnowledge: hasContext || searchedFound,
				model,
				usage,
				collectedContact: savedContact,
				collectedCustomFields: savedCustomFields,
				noAnswer: null,
				imageLines: null,
			};
		}
		return {
			text: "Sorry, I couldn't generate an answer. Please try again.",
			usedKnowledge: hasContext || searchedFound,
			model,
			usage,
			collectedContact: savedContact,
			collectedCustomFields: savedCustomFields,
			noAnswer: null,
			imageLines: null,
		};
	}
	log.info('output_length', { length: text.length });
	log.info('answer_generated', { text, usedKnowledge: hasContext || searchedFound, history: history.length, status: 'success' });
	const resultJson = JSON.parse(text);
	log.info('gemini_response_parsed', { resultJson });
	// Both paths end in the same sanitizers, so a value the model invented is
	// dropped identically whether it came from the JSON field or the function call.
	const collectedContact = sanitizeExtractedContactDetails(toolCaptured ? toolCaptured.contact : resultJson.collected_contact);
	const collectedCustomFields = sanitizeCollectedCustomFields(
		toolCaptured ? toolCaptured.customFields : resultJson.collected_custom_fields,
		customFieldKeys,
	);
	// Only a real boolean counts; anything else (absent, a string, a model that
	// ignored the field) is "unknown" so the caller can fall back rather than
	// read a missing flag as an answered question.
	const noAnswer = typeof resultJson.no_answer === 'boolean' ? resultJson.no_answer : null;
	// Only whole, positive numbers count; anything else (absent, wrong type) is
	// "did not report" so a missing field can never be read as "used nothing".
	const imageLines = Array.isArray(resultJson.image_lines)
		? resultJson.image_lines.filter((n: unknown): n is number => typeof n === 'number' && Number.isInteger(n) && n > 0)
		: null;
	log.info('answer_reported', { noAnswer, imageLines, usedKnowledge: hasContext || searchedFound });
	const reply = typeof resultJson.result === 'string' ? stripEmDashes(resultJson.result) : resultJson.result;
	return { text: reply, usedKnowledge: hasContext || searchedFound, model, usage, collectedContact, collectedCustomFields, noAnswer, imageLines };
}
