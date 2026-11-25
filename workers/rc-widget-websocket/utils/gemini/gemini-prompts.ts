import { MESSAGE_SENDER_TYPE } from '../../lib/constants/chat-room.constants';
import {
	buildTeamPromptForFreePlanOnly,
	getDataCollectionCustomFields,
	type DataCollectionCustomFieldSpec,
	type KnownCustomerDetails,
} from './gemini-templates';
import type { GroupedTeamWithPlanLimit } from '../../lib/types/chat-room.types';
import type { MessageRecord } from '../../lib/types/supabase.types';
import { createLogger } from '../logger';
import { CONTACT_TOOL_INSTRUCTION } from '../contact-tools';
import { KNOWLEDGE_TOOL_INSTRUCTION } from '../knowledge-tool';

const log = createLogger('gemini_prompts');

// Contact details the CUSTOMER volunteers in their message — extracted by the
// answer model so they can be persisted. Acts as the fallback for the intent
// engine's own extraction (used when that engine timed out or failed).
const COLLECTED_CONTACT_PROPERTY = {
	collected_contact: {
		type: 'object',
		nullable: true,
		description:
			'Contact details the CUSTOMER provided about themselves in their latest message. Use null for any field not provided, and null for the whole object when none were provided. Never invent values.',
		properties: {
			name: { type: 'string', nullable: true },
			email: { type: 'string', nullable: true },
			phone: { type: 'string', nullable: true },
		},
	},
} as const;

/**
 * Answers to the team's own custom data-collection fields, keyed by field key so
 * they can be written straight to contacts.metadata.collected. Omitted entirely
 * when the team configured none — an empty `properties` object is not a valid
 * schema, and there is nothing to extract.
 */
const getCollectedCustomFieldsProperty = (customFields: DataCollectionCustomFieldSpec[]): Record<string, any> => {
	if (customFields.length === 0) return {};
	return {
		collected_custom_fields: {
			type: 'object',
			nullable: true,
			description:
				'Answers the CUSTOMER gave in their latest message to the business-specific details listed in the Customer Data Collection section. Use null for any detail they did not answer, and null for the whole object when they answered none. Never invent values.',
			properties: Object.fromEntries(
				customFields.map((field) => [
					field.key,
					{ type: 'string', nullable: true, description: field.type === 'text' ? field.label : `${field.label} (${field.type})` },
				]),
			),
		},
	};
};

/**
 * The model's own verdict on whether it actually answered. Read by the widget
 * DO to decide whether the owner's "When No Information is Available → Create a
 * ticket" choice has to raise a ticket for this turn (utils/fallback-mode.ts
 * `shouldRaiseNoAnswerTicket`).
 *
 * It exists because the deterministic signals cannot cover the common case: the
 * intent engine judges the turn before retrieval, and in whole-KB retrieval
 * mode chunks are always "found", so nothing downstream can tell an answer from
 * a polite "I don't have that" except the model that wrote it.
 */
const NO_ANSWER_PROPERTY = {
	no_answer: {
		type: 'boolean',
		description:
			'True ONLY when the customer asked something and your reply does not answer it — because the information provided does not cover it, so you told them you do not have it, deflected, or merely promised a follow-up. False when your reply actually answers the question, and false when there was no question to answer (a greeting, thanks, small talk, or a message that only hands over contact details).',
	},
} as const;

const getResponseSchema = (
	imageEnabled: boolean,
	hasKnowledge: boolean,
	customFields: DataCollectionCustomFieldSpec[],
	contactAsTool: boolean,
): Record<string, any> => {
	// With CONTACT_CAPTURE=tools the customer's details come from the
	// save_contact_details function call (utils/contact-tools.ts), so the two
	// fields that used to carry them leave the schema.
	let responseSchema: Record<string, any> = {
		type: 'object',
		properties: {
			result: {
				type: 'string',
				description: 'The result of the customer question. Response should be in markdown format',
			},
			...(contactAsTool ? {} : COLLECTED_CONTACT_PROPERTY),
			...NO_ANSWER_PROPERTY,
			...(contactAsTool ? {} : getCollectedCustomFieldsProperty(customFields)),
		},
	};
	if (imageEnabled) {
		responseSchema = {
			...responseSchema,
			// An optional field is one the model may simply not write. QA (2026-09-29):
			// the same "Products?" turn, with the products picture in context every
			// time, listed it once in five asks and left `image_lines` out the other
			// four — so the verdict is required, and [] is the way to say "none".
			required: ['result', 'image_lines'],
			properties: {
				...responseSchema.properties,
				image_lines: {
					type: 'array',
					items: { type: 'integer' },
					description:
						'ALWAYS include this field. Among the knowledge lines that carry an ImageURL, the numbers (the "- N." prefix) of those whose picture shows what your answer is about — the same product, service or feature the customer asked about. A fitting picture is preferred over none: when the customer asks about what a picture line shows, list it. Empty ([]) when no such line exists, when the customer only greeted, thanked or said goodbye, and when a picture is merely related or nearby. Never list a line that has no ImageURL.',
				},
				show_cta: {
					type: 'boolean',
					description: 'Whether to show the CTA in the result. This is only applicable if the knowledge chunk has a CTA URL.',
				},
			},
		};
	}
	if (!hasKnowledge) {
		responseSchema = {
			type: 'object',
			properties: {
				result: {
					type: 'string',
					description: 'The result of the customer question. Response should be in markdown format',
				},
				...(contactAsTool ? {} : COLLECTED_CONTACT_PROPERTY),
				...NO_ANSWER_PROPERTY,
				...(contactAsTool ? {} : getCollectedCustomFieldsProperty(customFields)),
			},
		};
	}
	return responseSchema as Record<string, any>;
};

export function buildGeminiContextualSystemPrompt(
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
	imageEnabled: boolean,
	hasKnowledge: boolean,
	known: KnownCustomerDetails | null = null,
	/** CONTACT_CAPTURE=tools: the details come from a function call, not the JSON answer. */
	contactAsTool = false,
	/** KNOWLEDGE_TOOL=tools: the model may call search_knowledge before conceding. */
	knowledgeAsTool = false,
): {
	prompt: string;
	responseMimeType: string | undefined;
	schema: Record<string, any> | undefined;
	customFieldKeys: string[];
	customFields: DataCollectionCustomFieldSpec[];
} {
	const basePrompt = buildTeamPromptForFreePlanOnly(team, imageEnabled, hasKnowledge, known);
	const prompt = [basePrompt, contactAsTool ? CONTACT_TOOL_INSTRUCTION : null, knowledgeAsTool ? KNOWLEDGE_TOOL_INSTRUCTION : null]
		.filter(Boolean)
		.join('\n\n');
	const customFields = getDataCollectionCustomFields(team.data_collection_config);
	return {
		prompt,
		responseMimeType: 'application/json',
		schema: getResponseSchema(imageEnabled, hasKnowledge, customFields, contactAsTool),
		// Handed back so the caller can validate the model's answer against the
		// keys we actually asked for — an unknown key is never persisted.
		customFieldKeys: customFields.map((field) => field.key),
		// And the full specs, which the contact tool declares its parameters from.
		customFields,
	};
}

export function buildGeminiUserMessage({
	customerMessage,
	history,
	updatedSummary,
	knowledge,
	liveData,
	offers,
	ctas,
	guidance,
	externalAction,
}: {
	customerMessage: string;
	history: Pick<MessageRecord, 'content' | 'sender_type'>[];
	updatedSummary: string | null;
	knowledge?: string | null;
	/** Fresh response from a connected external API — outranks `knowledge`. */
	liveData?: string | null;
	/** Active offers/upsells the model may surface when contextually relevant. */
	offers?: string | null;
	/** Standalone action buttons (KB → CTAs tab) the model may append. */
	ctas?: string | null;
	/** Sufficiency-gate directive (spec §8) — steers partial/insufficient turns. */
	guidance?: string | null;
	/** External API request directive (ask / confirm / report) — utils/external-api.ts. */
	externalAction?: string | null;
}): string {
	const sections: string[] = [];
	const hasExternalAction = typeof externalAction === 'string' && externalAction.trim() !== '';
	const hasLiveData = (typeof liveData === 'string' && liveData.trim() !== '') || hasExternalAction;
	const hasOffers = typeof offers === 'string' && offers.trim() !== '';
	const hasCtas = typeof ctas === 'string' && ctas.trim() !== '';
	log.info('knowledge', { knowledge, hasLiveData, hasOffers, hasCtas, customerMessage });
	if ((typeof knowledge !== 'string' || knowledge.trim() === '') && !hasLiveData && !hasOffers && !hasCtas) {
		return `
## No Relevant Information

The retrieved knowledge contains no information that can answer a factual question.

### Step 1 — Greeting or small talk?
First decide whether the customer's message is ONLY a greeting, farewell, thanks, or social pleasantry with no factual question in it (e.g. "hi", "hello", "good morning", "how are you?", "thanks", "bye").

If YES:
- Reply warmly and briefly in the customer's language.
- Do NOT introduce yourself by name, and do NOT claim you couldn't find information or that anything failed.
- Do NOT answer any business question here — simply greet them and invite them to ask how you can help.
- Set \`no_answer\` to false: there was no question to answer.

### Step 2 — Otherwise (an actual question we cannot answer)
If the message contains a real question or request:
- Do NOT use your own knowledge, assumptions, or general world knowledge.
- Do NOT infer, guess, or fabricate any information.
- Do NOT use the conversation summary or previous messages as factual evidence.
- Never claim something unless it exists in the retrieved knowledge.
- Never blame the system, and never mention internal tools, data sources, lookups, or retrieval.
- Politely inform the customer that you don't have that information, and invite them to rephrase their question or contact support if needed.
- Set \`no_answer\` to true: the customer asked something your reply does not answer.

Customer Question:
${customerMessage.trim()}
`;
	}
	if (updatedSummary) {
		sections.push(`Conversation Summary:\n${updatedSummary}`);
	} else {
		const historyLines = history
			.map((message) => {
				const role =
					message.sender_type === MESSAGE_SENDER_TYPE.USER
						? 'Customer'
						: message.sender_type === MESSAGE_SENDER_TYPE.AGENT
							? 'Agent'
							: 'Bot';
				return `${role}: ${message.content}`;
			})
			.join('\n');

		if (historyLines) {
			sections.push(`Conversation History:\n${historyLines}`);
		}
	}

	// Live API data outranks the knowledge base: it was fetched moments ago
	// from the business's own system, so on any conflict it wins.
	if (typeof liveData === 'string' && liveData.trim() !== '') {
		sections.push(
			`Live System Data (just fetched from the business's connected system — authoritative and current; when it conflicts with Relevant Information, trust the Live System Data):\n${liveData!.trim()}`,
		);
	}
	if (typeof knowledge === 'string' && knowledge.trim() !== '') {
		sections.push(`Relevant Information:\n${knowledge}`);
	}

	if (hasOffers) {
		// Mirrors the dashboard engine's UPSELL block (lib/ai-setup/
		// prompt-builder.ts) — keep the two rule sets in sync. Every active,
		// in-schedule offer/upsell is surfaced (plan-gated upstream); there is no
		// owner upsell on/off toggle.
		sections.push(
			`Current Offers / Promotions (the ONLY offers you may mention):\n${offers!.trim()}\n` +
				`How to use these:\n` +
				`- Always answer the customer's actual question FIRST — a recommendation is an add-on, never a replacement for the answer.\n` +
				`- Items tagged [UPSELL] are recommendations the business wants suggested proactively: when one genuinely relates to what the customer is asking about or trying to achieve (a related product/service, pricing, availability, or booking/purchase intent), recommend the single best match with one short, natural sentence linking it to their need, then present its card.\n` +
				`- Items tagged [OFFER] are promotions: share the relevant one(s) whenever the customer asks about offers, promotions, deals, or discounts — and proactively only when one directly fits their need.\n` +
				`- Read the conversation: NEVER pitch while the customer is frustrated, complaining, or reporting a problem, and never re-suggest an item already presented or declined earlier in this conversation (check the history/summary). At most ONE proactive suggestion per reply — be helpful, not pushy.\n` +
				`- Never invent an offer, price, date, image, button, or terms. When you DO present an offer, you MUST render it as a CARD using EXACTLY this single-line markup inside your reply (omit any field you don't have) — never as plain text or a raw URL:\n` +
				`[[card|title=TITLE|subtitle=SUBHEADING|price=PRICE|image=IMAGE_URL|desc=DESCRIPTION|btn=BUTTON_LABEL|url=BUTTON_URL|tc=TERMS]]\n` +
				`Use the offer's Heading as the card title (fall back to its Name), its Sub-heading as subtitle, its Button label + URL for btn/url, and its Terms (if any) as tc — join multiple terms with ' · ' so the card markup stays a single line. Present at most 2 cards in a single reply.`,
		);
	}

	if (hasCtas) {
		// Mirrors the retired dashboard engine's ACTION BUTTONS block — the widget
		// front-end (public/widget/frame.html) renders [[cta:Label|URL]] as a real
		// clickable button, for bot messages only.
		sections.push(
			`Action Buttons (the ONLY buttons you may offer):\n${ctas!.trim()}\n` +
				`How to use these:\n` +
				`- When your reply naturally calls for one of these actions, append the button on its OWN line at the END of the reply using EXACTLY this markup: [[cta:LABEL|URL]]\n` +
				`- Offer a button only when it genuinely helps the customer's current request — each button's "Offer when" hint tells you the right moment. At most ONE button per reply.\n` +
				`- NEVER paste a button's URL as visible text, and never invent a button, label, or URL that is not in this list.\n` +
				`- Do not re-offer a button already presented or declined earlier in this conversation (check the history/summary).`,
		);
	}

	// The business's connected system decides what this reply must do about a
	// live request (collect details, confirm, report the real outcome). It sits
	// next to the question so it carries recency weight, and it wins over the
	// knowledge base: a confirmation or a reported failure is not something the
	// knowledge base can contradict.
	if (hasExternalAction) {
		sections.push(`Connected system — what this reply must do (follow strictly):\n${externalAction!.trim()}`);
	}

	// Sufficiency directive last-but-one so it carries recency weight without
	// displacing the question itself.
	if (typeof guidance === 'string' && guidance.trim() !== '') {
		sections.push(`Answering guidance (follow strictly):\n${guidance.trim()}`);
	}

	sections.push(`Customer Question:\n${customerMessage.trim()}`);

	return sections.join('\n\n');
}
