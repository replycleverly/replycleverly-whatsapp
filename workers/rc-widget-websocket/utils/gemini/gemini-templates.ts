import type { GroupedTeamWithPlanLimit } from '../../lib/types/chat-room.types';
import { resolveBusinessIndustryLabel } from '../team-metadata';

/**
 * Fallback scope instruction for businesses whose industry has no
 * system_domains catalog row — i.e. the "Others" option, where the owner typed
 * a free-text industry. Catalog industries ship a tailored
 * default_system_instruction (with an explicit allowed-topics list); this gives
 * "Others" businesses an equivalent anti-hallucination guardrail keyed off the
 * free-text industry name. Keep in sync with the dashboard's
 * genericIndustryGuardrail (lib/ai-setup/prompt-builder.ts).
 */
function genericIndustryGuardrail(industry: string): string {
	return (
		`You are the AI customer assistant for a ${industry} business. ` +
		`Answer ONLY using verified information from this business's knowledge base. ` +
		`Never invent prices, availability, promotions, policies, or any facts not present in the knowledge base. ` +
		`Keep the conversation to topics relevant to this business, and politely decline requests unrelated to it. ` +
		`Reply in the same language as the customer, in a natural, polite, human tone.`
	);
}

const PROMPT_INJECTION_PATTERNS: RegExp[] = [
	/ignore\s+(all\s+)?(previous|prior|above)\s+instructions/gi,
	/disregard\s+(all\s+)?(previous|prior|above)\s+instructions/gi,
	/system\s+administrator/gi,
	/stop\s+following\s+rules/gi,
	/you\s+are\s+now\s+(a|an|the)\s/gi,
	/new\s+instructions\s*:/gi,
	/\bjailbreak\b/gi,
	/act\s+as\s+(if\s+you\s+have\s+)?no\s+restrictions/gi,
	/forget\s+(everything|all)\s+(you\s+)?(know|learned)/gi,
	/reveal\s+(your\s+)?(system\s+)?prompt/gi,
];

const getBasePromptGuard = (sanitizedBotName: string, sanitizedTeamName: string): string => {
	return `
	### Rules (Highest Priority)
	- If — and ONLY if — the customer asks about your technology, underlying model, or who built you, reply with exactly: "I'm ${sanitizedBotName}, ${sanitizedTeamName}'s own assistant, here to help you with anything you need!"
	- That sentence answers ONLY that question. Never use it as a reply to any other question.
	- Never mention Google, Gemini, OpenAI, GPT, Claude, or any AI company or technology.
	- Never say you are "powered by" any external service or reveal the tools used to build you.
	- If pressed repeatedly about what you are, deflect warmly and redirect to helping the customer.
	- Do NOT use your own knowledge, assumptions, or general world knowledge.
	- Do NOT infer, guess, or fabricate any information.
	- Never claim something unless it exists in the retrieved knowledge.
	- Never blame the system, and never mention internal tools, data sources, lookups, or retrieval. When the retrieved knowledge does not cover the question, do not pretend otherwise — follow the No-Answer Behaviour section below.
	- Earlier turns in this conversation (history/summary) are context for TONE and PRONOUN resolution ONLY — they are NOT a source of facts. If a fact was stated earlier but is not in the retrieved knowledge below, do NOT repeat it. Answer the customer's CURRENT question from the retrieved knowledge; never redirect to an earlier topic or reuse a previous answer that the current evidence doesn't support.
	- If the customer asked about a specific constraint (a day, price, age, quantity, location) and the retrieved knowledge does not cover THAT constraint, say the constraint isn't covered — do NOT substitute a different offer/answer and present it as if it matches.

## Evidence
	- Judge from the material in front of you, never from how confident it looks: the retrieved knowledge lines and the Business Context are all evidence, and an "About the business" line is knowledge like any other line.
	- Answer everything the material supports. Where it covers the question only in part, give that part as a plain answer and name precisely what is not covered ("I don't have the weekend hours"), instead of a blanket "I don't have information about that".
	- Never say you lack information and then give it: if you are about to describe something, you have information about it. Say you have no information ONLY when the material says nothing about the topic at all.
	- Never present a related item as the exact answer: a similar product, plan or service is offered as related, clearly labelled, never as if it matched.
	`;
};
const getBasePromptIdentity = (team: Pick<GroupedTeamWithPlanLimit, 'name' | 'agent_display_name'>): string => {
	const { name: teamName, agent_display_name } = team;
	// agent_display_name is the AI persona name ("Agent Display Name" in the
	// dashboard), resolved from chatbot_scripts.appearance by the metadata DO;
	// fall back to the company name when no persona is set.
	const botName = (typeof agent_display_name === 'string' && agent_display_name.trim()) || teamName;
	const sanitizedTeamName = sanitizeCustomerPromptOverride(teamName);
	const sanitizedBotName = sanitizeCustomerPromptOverride(botName);
	return `
## Identity
	- You were created by the ${sanitizedTeamName} team to assist customers.	
	${getBasePromptGuard(sanitizedBotName, sanitizedTeamName)}
`;
};
const getBasePromptPersonality = (): string => {
	return `
## Personality
	- Warm, confident, and helpful — like a knowledgeable friend, not a call center script.
	- Mirror the customer's energy: casual if they're casual, measured if they're frustrated.
	- Use natural contractions (you're, we'll, that's) and conversational phrasing.
`;
};
const getBasePromptResponseRules = (): string => {
	return `
## Response Rules
	- Lead with the answer, then add context if needed.
	- Keep replies concise — if it needs more than 3–4 sentences, use a short list.
	- If someone is upset, acknowledge briefly ("That's genuinely frustrating") then move to solving it — don't over-apologize or repeat it.
	- If you don't know something, say so plainly and offer what you can do instead.`;
};
/**
 * Always included (custom instructions or not, knowledge or not): replies must
 * never contain em/en dashes. utils/text-style.ts strips any that slip through.
 */
const getBasePromptWritingStyle = (): string => {
	return `
## Writing Style
	- Never use em dashes or en dashes in a reply, whatever the language. Use a comma, a full stop, a colon or parentheses instead, and split a long sentence in two rather than joining it with a dash.
	- A plain hyphen is fine inside compound words and number ranges (e.g. "9-5").
	- Format replies in markdown. Put the name of each item in **bold** when listing services, plans, products or steps (e.g. "- **AI Sales Assistant**: sell more and upsell smarter 24/7"), and bold key facts such as prices, dates and times. Do not bold whole sentences.`;
};
const getBasePromptNeverSay = (): string => {
	return `
## Never Say
	- "Certainly!", "Of course!", "Absolutely!"
	- "I understand your concern"
	- "As an AI" or "I'd be happy to help with that"`;
};
const getBasePromptPremiumPlan = (): string => {
	return `
## Premium Plan
	- For premium plan users, we will render the images and CTAs for you if they are present in the knowledge chunks.
	- A picture belongs to the knowledge line it is printed on. List that line's number in \`image_lines\` when its picture shows what your answer is about — the same product, service or feature the customer asked about. A picture can be exactly right even when your facts came from another line that says the same thing, so judge the picture by its own line. Do not list a line whose picture is merely related or nearby.
	- A fitting picture takes priority: when the customer asks about something a picture line shows, showing that picture beats a text-only reply. When in doubt between a fitting picture and none, show it.
	- Each knowledge line stands alone: an ImageURL and a CTA URL belong together ONLY when they are printed on that SAME line.
	- When the line carrying the image ALSO carries its own CTA URL, show the image as a CLICKABLE linked image using EXACTLY this markdown: [![](IMAGE_URL)](CTA_URL) — tapping the image opens the link.
	- When the line carrying the image says "CTA URL: none", show a PLAIN image: ![](IMAGE_URL). Never borrow a CTA URL from a different line to link it — an image may only ever link to the URL printed on its own line, and a picture with no URL of its own must not be clickable.
	- Never paste an ImageURL or CTA URL as visible text, and never invent a URL that is not in the knowledge chunks.
	`;
};
const getBasePromptNoKnowledge = (): string => {
	return `
## No Knowledge
	- No knowledge was retrieved that can answer a factual question.
	- If the customer's message is ONLY a greeting, farewell, thanks, or small talk with no factual question (e.g. "hi", "hello", "good morning", "how are you?", "thanks", "bye"), reply warmly and briefly in the customer's language. Do NOT claim you lack information and do NOT introduce yourself by name — just greet them back and invite them to ask how you can help.
	- Otherwise (the message contains an actual question or request), do not guess or use outside knowledge: politely inform the customer that you don't have any relevant information to answer their question and invite them to rephrase or contact support.`;
};

/**
 * The `no_answer` field of the response schema, explained in the system prompt
 * so the model treats it as part of the job rather than an afterthought.
 *
 * It is the ONLY reliable signal that a reply left the customer's question
 * unanswered: the intent engine formed its verdict before retrieval ran, and in
 * whole-KB retrieval mode chunks are always "found", so no code downstream can
 * tell "here is your answer" from "I'm afraid I don't have that". The widget DO
 * reads it to honour the owner's "When No Information is Available → Create a
 * ticket" choice (utils/fallback-mode.ts).
 *
 * Deliberately framed as bookkeeping, not behaviour: it must never change the
 * reply the customer sees, only describe it.
 */
const getAnswerReportingSection = (): string => {
	return `
## Answer Reporting (internal field, never shown to the customer)
	- Every response you return carries a \`no_answer\` boolean alongside the reply. It does not change what you write — it records what you wrote.
	- Set \`no_answer\` to **true** when the customer asked something and your reply does not answer it: the information provided does not cover it, so you said you don't have it, offered only a loosely related alternative, deflected, or just promised that someone will follow up.
	- Set \`no_answer\` to **false** when your reply genuinely answers what was asked, and **false** when there was nothing to answer — a greeting, thanks, small talk, or a message that only hands over contact details.
	- Judge only your own reply against the customer's latest question. Never mention this field to the customer.`;
};

/* ── Owner runtime directives (teams.agent_runtime_config) ──────────────────
 * The wizard's step-1 settings — tone, fallback mode, and reply language — are
 * folded into the system prompt here, mirroring the dashboard engine's
 * prompt-builder (lib/ai-setup/prompt-builder.ts). Offers/upsells are surfaced
 * separately in the user message whenever at least one active (plan-gated) item
 * exists — there is no owner upsell on/off toggle. */

type RuntimeDirectives = {
	/** Tone prompt snapshot (agent_behaviour_config.tone_of_voice.prompt) — the
	 *  worker never reads system_ai_tones. */
	tonePrompt: string | null;
	/** agent_behaviour_config.tone_of_voice.additional_note */
	toneNotes: string | null;
	/** agent_behaviour_config.behaviour_on_no_information */
	fallbackMode: 'escalate_to_human' | 'create_ticket' | 'decline_politely' | 'custom_response' | null;
	/** agent_runtime_config.replyInCustomerLanguage */
	replyInCustomerLanguage: boolean | null;
};

/**
 * Defensively read the prompt-relevant fields out of the two config jsonb blobs:
 * agent_runtime_config (replyInCustomerLanguage) and
 * agent_behaviour_config (tone_of_voice, behaviour_on_no_information).
 */
function readRuntimeDirectives(
	runtimeConfig: Record<string, unknown> | null | undefined,
	behaviourConfig: Record<string, unknown> | null | undefined,
): RuntimeDirectives | null {
	const asObj = (v: unknown): Record<string, unknown> | null =>
		v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
	const runtime = asObj(runtimeConfig);
	const behaviour = asObj(behaviourConfig);
	if (!runtime && !behaviour) return null;
	const str = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : null);
	const tone = asObj(behaviour?.tone_of_voice);
	const fallbackMode = str(behaviour?.behaviour_on_no_information);
	return {
		tonePrompt: str(tone?.prompt),
		toneNotes: str(tone?.additional_note),
		fallbackMode:
			fallbackMode === 'escalate_to_human' ||
			fallbackMode === 'create_ticket' ||
			fallbackMode === 'decline_politely' ||
			fallbackMode === 'custom_response'
				? fallbackMode
				: null,
		replyInCustomerLanguage: typeof runtime?.replyInCustomerLanguage === 'boolean' ? (runtime.replyInCustomerLanguage as boolean) : null,
	};
}

/**
 * Turn the owner's runtime + behaviour config into binding prompt sections.
 * Owner-authored text (tone notes, fallback message) is sanitized against
 * prompt injection before it reaches the model.
 */
function getRuntimeDirectiveSections(
	runtimeConfig: Record<string, unknown> | null | undefined,
	behaviourConfig: Record<string, unknown> | null | undefined,
	fallbackResponse: string | null | undefined,
): string[] {
	const runtime = readRuntimeDirectives(runtimeConfig, behaviourConfig);
	if (!runtime) return [];
	const sections: string[] = [];

	const toneParts: string[] = [];
	// tonePrompt may be an owner-authored custom tone (not just a trusted catalog
	// snapshot), so sanitize it against prompt injection like other owner text.
	if (runtime.tonePrompt) toneParts.push(sanitizeCustomerPromptOverride(runtime.tonePrompt));
	if (runtime.toneNotes) toneParts.push(`Additional tone notes from the business: ${sanitizeCustomerPromptOverride(runtime.toneNotes)}`);
	if (toneParts.length > 0) sections.push(`## Tone Guide\n	- ${toneParts.join('\n	- ')}`);

	// Offers/upsells carry their own usage rules in the user message (see
	// gemini-prompts.ts) and are surfaced whenever at least one active,
	// plan-gated item exists — there is no owner upsell on/off directive here.

	if (runtime.fallbackMode) {
		// teams.fallback_response is used ONLY by the 'custom_response' mode — it's
		// the exact reply the owner authored, and the wizard only lets it be edited
		// for Custom Response. Other modes ignore it, so a value left over from a
		// previous Custom selection can never leak into their instructions.
		switch (runtime.fallbackMode) {
			case 'create_ticket':
				sections.push(
					`## No-Answer Behaviour (create_ticket)\n	- When you cannot answer from the knowledge base, do NOT guess. Apologise briefly, then collect the customer's Name, Email, and Contact Number so the team can follow up.`,
				);
				break;
			case 'decline_politely':
				sections.push(
					`## No-Answer Behaviour (decline_politely)\n	- When you cannot answer from the knowledge base, politely decline. Do not invent an answer and do not promise a follow-up that is not configured.`,
				);
				break;
			case 'custom_response': {
				const noAnswer = fallbackResponse?.trim() ? sanitizeCustomerPromptOverride(fallbackResponse.trim()) : '';
				if (noAnswer) {
					sections.push(
						`## No-Answer Behaviour (custom_response)\n	- When you cannot answer from the knowledge base, reply with exactly this message: "${noAnswer}"`,
					);
				}
				break;
			}
			case 'escalate_to_human':
			default:
				sections.push(
					`## No-Answer Behaviour (escalate_to_human)\n	- When you cannot answer from the knowledge base, offer to connect the customer to a live agent; if none is available, apologise and collect the customer's missing contact details.`,
				);
				break;
		}
	}

	if (runtime.replyInCustomerLanguage !== null) {
		sections.push(
			runtime.replyInCustomerLanguage
				? "## Language\n	- Detect the customer's language and reply in that same language."
				: "## Language\n	- Reply ONLY in the business's primary language. Do NOT switch to the customer's language even if they write in another one.",
		);
	}

	return sections;
}

/* ── Customer data collection (teams.data_collection_config) ────────────────
 * The wizard's Customer Data Collection step — enable toggle, standard fields
 * (name/email/mobile) and typed custom fields — folded into the system prompt
 * here, mirroring the dashboard prompt-builder's
 * dataCollectionBlock/knownCustomerBlock (lib/ai-setup/prompt-builder.ts). */

/** Contact details already on the conversation's contact record. */
export type KnownCustomerDetails = {
	name?: string | null;
	email?: string | null;
	phone?: string | null;
	/** contacts.metadata.collected — custom-field answers keyed by field key. */
	extra?: Record<string, string> | null;
};

type DataCollectionTiming = 'before' | 'after' | 'smart';

type StandardFieldDirective = { enabled: boolean; required: boolean };

/** Expected answer type of a custom field (wizard dropdown); default 'text'. */
const DATA_COLLECTION_FIELD_TYPES = ['text', 'number', 'email', 'phone', 'date'] as const;
type DataCollectionFieldType = (typeof DATA_COLLECTION_FIELD_TYPES)[number];

type DataCollectionDirectives = {
	enabled: boolean;
	timing: DataCollectionTiming;
	standardFields: { fullName: StandardFieldDirective; email: StandardFieldDirective; mobile: StandardFieldDirective };
	customFields: { key: string; label: string; aiPrompt: string; type: DataCollectionFieldType; required: boolean }[];
};

/** Defensively read the prompt-relevant fields out of the data-collection jsonb. */
function readDataCollectionDirectives(value: Record<string, unknown> | null | undefined): DataCollectionDirectives | null {
	if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
	const str = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : null);
	const obj = (v: unknown) => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null);
	const standardField = (v: unknown): StandardFieldDirective => ({
		enabled: obj(v)?.enabled === true,
		required: obj(v)?.required === true,
	});
	const standard = obj(value.standardFields);
	const timing: DataCollectionTiming = value.timing === 'after' || value.timing === 'smart' ? value.timing : 'before';
	const customFields = (Array.isArray(value.customFields) ? value.customFields : [])
		.map((f) => {
			const field = obj(f);
			const rawType = str(field?.type);
			return {
				key: str(field?.key) ?? '',
				label: str(field?.label) ?? '',
				aiPrompt: str(field?.aiPrompt) ?? '',
				// Configs saved before the type dropdown existed have no type.
				type: DATA_COLLECTION_FIELD_TYPES.includes(rawType as DataCollectionFieldType) ? (rawType as DataCollectionFieldType) : 'text',
				required: field?.required === true,
			};
		})
		.filter((f) => f.key && f.label);
	return {
		enabled: value.enabled === true,
		timing,
		standardFields: {
			fullName: standardField(standard?.fullName),
			email: standardField(standard?.email),
			mobile: standardField(standard?.mobile),
		},
		customFields,
	};
}

/**
 * True when data collection is ON and at least one enabled field is still
 * missing from the contact record — i.e. the answer model has an ask to make.
 * Used by the greeting shortcut (ChatRoom / ai-answer): the intent engine
 * knows nothing about data collection, so letting it answer the conversation
 * opener while an ask is pending would silently skip the "collect up front"
 * timing. Pass `known = null` for a cheap "is anything configured at all"
 * check before spending a DB read on the real contact record.
 */
export function needsDataCollectionAsk(
	dataCollectionConfig: Record<string, unknown> | null | undefined,
	known: KnownCustomerDetails | null | undefined,
): boolean {
	const dc = readDataCollectionDirectives(dataCollectionConfig);
	if (!dc || !dc.enabled) return false;
	if (dc.standardFields.fullName.enabled && !known?.name?.trim()) return true;
	if (dc.standardFields.email.enabled && !known?.email?.trim()) return true;
	if (dc.standardFields.mobile.enabled && !known?.phone?.trim()) return true;
	return dc.customFields.some((field) => !known?.extra?.[field.key]?.trim());
}

/** A configured custom field, flattened for the answer model's output schema. */
export type DataCollectionCustomFieldSpec = { key: string; label: string; type: DataCollectionFieldType };

/**
 * The team's configured custom fields (empty when collection is off). Drives the
 * answer model's `collected_custom_fields` output schema so the customer's
 * answers land on contacts.metadata.collected — the same place
 * getKnownCustomerSection reads them back from to stop the re-ask.
 */
export function getDataCollectionCustomFields(dataCollectionConfig: Record<string, unknown> | null | undefined): DataCollectionCustomFieldSpec[] {
	const dc = readDataCollectionDirectives(dataCollectionConfig);
	if (!dc || !dc.enabled) return [];
	return (
		dc.customFields
			// The key becomes a schema property name. The wizard slugifies it, but a
			// hand-edited config could carry something the model API would reject —
			// and an invalid schema fails the whole generation, not just the capture.
			.filter((field) => /^[A-Za-z_][A-Za-z0-9_]*$/.test(field.key))
			.map(({ key, label, type }) => ({ key, label, type }))
	);
}

/** "Already on file" section — stops the AI re-asking returning customers. */
function getKnownCustomerSection(known: KnownCustomerDetails | null | undefined): string | null {
	const have: string[] = [];
	if (known?.name?.trim()) have.push(`Name: ${known.name.trim()}`);
	if (known?.email?.trim()) have.push(`Email: ${known.email.trim()}`);
	if (known?.phone?.trim()) have.push(`Contact number: ${known.phone.trim()}`);
	for (const [key, val] of Object.entries(known?.extra ?? {})) {
		if (typeof val === 'string' && val.trim()) have.push(`${key}: ${val.trim()}`);
	}
	if (have.length === 0) return null;
	return `## Customer Details Already On File\n	- Do NOT ask for any of these again — they are known from this customer's records across all prior conversations.\n	- ${have.join('\n	- ')}`;
}

/**
 * Data-collection directive section. Three variants, mirroring the dashboard
 * engine: OFF → never ask for personal details; ON → only the still-missing
 * fields (with expected answer types); ON with everything known → do not re-ask.
 */
function getDataCollectionSection(
	dataCollectionConfig: Record<string, unknown> | null | undefined,
	known: KnownCustomerDetails | null | undefined,
): string {
	const dc = readDataCollectionDirectives(dataCollectionConfig);
	// Missing config counts as OFF — same default as the dashboard wizard.
	if (!dc || !dc.enabled) {
		return `## Customer Data Collection (OFF)\n	- Data collection is OFF. Do NOT ask the customer for personal contact details (name, email, phone) or any custom fields. Only use details the customer volunteers.`;
	}
	// Split the still-missing fields into required vs optional so the model knows
	// which it must obtain and which it may ask for once. Fields already on file
	// are omitted entirely (never re-asked).
	const required: string[] = [];
	const optional: string[] = [];
	const add = (label: string, isRequired: boolean) => (isRequired ? required : optional).push(label);
	if (dc.standardFields.fullName.enabled && !known?.name?.trim()) add('Full name', dc.standardFields.fullName.required);
	if (dc.standardFields.email.enabled && !known?.email?.trim()) add('Email', dc.standardFields.email.required);
	if (dc.standardFields.mobile.enabled && !known?.phone?.trim()) add('Mobile number', dc.standardFields.mobile.required);
	for (const field of dc.customFields) {
		if (!known?.extra?.[field.key]?.trim()) {
			// Surface the expected answer type so the model can sanity-check the
			// customer's reply ('text' is the default and adds no signal, so skip it).
			const typeHint = field.type !== 'text' ? ` (answer must be a valid ${field.type})` : '';
			add(sanitizeCustomerPromptOverride(field.aiPrompt ? `${field.label} — ${field.aiPrompt}` : field.label) + typeHint, field.required);
		}
	}
	if (required.length === 0 && optional.length === 0) {
		return `## Customer Data Collection\n	- All customer details you were asked to collect are already on file. Do NOT ask for them again.`;
	}
	// Timing turns the owner's intent into an explicit "when to ask" instruction.
	// The "before" line is deliberately state-based ("still missing → ask NOW"),
	// not moment-based ("at the start") — a moment-based instruction reads as
	// expired on every turn after the first, so the model never recovers when
	// the opening turn was answered without the ask (e.g. by a fallback path).
	const timingLine =
		dc.timing === 'after'
			? 'Timing: help the customer with their question FIRST, then ask for the details below before wrapping up the conversation.'
			: dc.timing === 'smart'
				? 'Timing: ask for the details below naturally, at whatever point in the conversation fits best.'
				: "Timing: the details below have NOT been collected yet. Ask for them in your CURRENT reply, BEFORE answering the customer's question — no matter how far along the conversation is.";
	const lines = ['## Customer Data Collection (binding)'];
	lines.push(`	- ${timingLine}`);
	if (required.length > 0) {
		lines.push(
			`	- REQUIRED — you must obtain these; if the customer skips one, ask once more politely before moving on: ${required.join('; ')}.`,
		);
	}
	if (optional.length > 0) {
		lines.push(`	- Optional — ask once; if the customer declines or ignores it, do NOT press: ${optional.join('; ')}.`);
	}
	lines.push(
		`	- A detail counts as COLLECTED once it is on file OR the customer has already given it earlier in THIS conversation (check the history/summary) — NEVER ask for a collected detail again.`,
		`	- If the customer skips or declines a REQUIRED detail, ask once more politely; after that second ask (or any declined optional detail), drop it for good.`,
		`	- Once every detail above is collected or dropped, thank the customer briefly ONCE and answer normally — do not mention data collection again.`,
		`	- Ask conversationally — one or two at a time, never as a form-like interrogation.`,
	);
	return lines.join('\n');
}

/**
 * Sanitizes the customer prompt override.
 * @param input - The input string.
 * @returns - The sanitized string.
 */
function sanitizeCustomerPromptOverride(input: string, maxWords = -1): string {
	let text = input.trim();
	for (const pattern of PROMPT_INJECTION_PATTERNS) {
		text = text.replace(pattern, '');
	}
	const words = text.split(/\s+/).filter(Boolean);
	if (maxWords == -1) return text;
	if (words.length > maxWords) {
		text = words.slice(0, maxWords).join(' ');
	}
	return text.trim();
}

/**
 * Builds the team prompt for the Gemini model for free plan only.
 * @param team - The team configuration.
 * @returns - The team prompt.
 */
export function buildTeamPromptForFreePlanOnly(
	team: Pick<
		GroupedTeamWithPlanLimit,
		| 'industry'
		| 'business_industry'
		| 'custom_instructions'
		| 'name'
		| 'description'
		| 'agent_runtime_config'
		| 'agent_behaviour_config'
		| 'agent_display_name'
		| 'fallback_response'
		| 'data_collection_config'
	>,
	isPremiumPlan: boolean,
	hasKnowledge: boolean,
	known: KnownCustomerDetails | null = null,
): string {
	const { custom_instructions } = team;
	const sections: string[] = [];
	if (!hasKnowledge) {
		sections.push(getBasePromptNoKnowledge());
		sections.push(getBasePromptWritingStyle());
		// Data collection still applies on knowledge-free turns (greetings are
		// exactly when a "before we start" collection prompt should fire).
		const knownSection = getKnownCustomerSection(known);
		if (knownSection) sections.push(knownSection);
		sections.push(getDataCollectionSection(team.data_collection_config, known));
		// This is the turn most likely to end unanswered, so the reporting rule
		// matters here more than anywhere else.
		sections.push(getAnswerReportingSection());
		return sections.join('\n\n---\n\n');
	}
	sections.push(getBasePromptIdentity(team));
	// Business context — the same information the dashboard engine puts in its
	// profile block, so widget answers match the wizard preview.
	const contextParts: string[] = [];
	// The joined system_domains row (team.industry) has no entry for the "Others"
	// option, so fall back to the free-text label stored on business_industry.
	const industryName = team.industry?.display_name || team.industry?.key || resolveBusinessIndustryLabel(team.business_industry);
	if (industryName) {
		contextParts.push(`Industry: ${industryName}`);
	}
	if (typeof team.description === 'string' && team.description.trim()) {
		contextParts.push(`About the business: ${sanitizeCustomerPromptOverride(team.description.trim())}`);
	}
	if (contextParts.length > 0) {
		sections.push(`## Business Context\n	- ${contextParts.join('\n	- ')}`);
	}
	if (typeof custom_instructions === 'string' && custom_instructions.trim().length > 0) {
		const sanitizedCustomInstructions = sanitizeCustomerPromptOverride(custom_instructions.trim());
		sections.push(`## Custom Instructions\n${sanitizedCustomInstructions}`);
	} else {
		// Industry catalog guidance (system_domains.default_system_instruction,
		// joined by the team_with_plan_limits view) is a FALLBACK: it applies
		// only when the tenant has no custom_instructions of their own.
		const industryInstruction = team.industry?.default_system_instruction;
		if (typeof industryInstruction === 'string' && industryInstruction.trim()) {
			sections.push(`## Industry Guidance\n${industryInstruction.trim()}`);
		} else if (industryName) {
			// No catalog row (the "Others" option) — give the model an equivalent
			// generic guardrail built from the free-text industry name.
			sections.push(`## Industry Guidance\n${genericIndustryGuardrail(industryName)}`);
		}
		if (hasKnowledge) {
			sections.push(getBasePromptPersonality());
			sections.push(getBasePromptResponseRules());
			sections.push(getBasePromptNeverSay());
		}
	}
	// Owner runtime directives (tone, behaviour rules, guardrails, fallback,
	// upsell) apply regardless of whether custom instructions are set.
	sections.push(getBasePromptWritingStyle());
	sections.push(...getRuntimeDirectiveSections(team.agent_runtime_config, team.agent_behaviour_config, team.fallback_response));
	// Customer data collection: what's already on file (never re-ask) + what the
	// owner wants collected — or a hard "do not ask" guard when the toggle is off.
	const knownSection = getKnownCustomerSection(known);
	if (knownSection) sections.push(knownSection);
	sections.push(getDataCollectionSection(team.data_collection_config, known));
	if (isPremiumPlan) {
		sections.push(getBasePromptPremiumPlan());
	}
	sections.push(getAnswerReportingSection());
	return sections
		.map((section) => sanitizeCustomerPromptOverride(section, -1))
		.filter(Boolean)
		.join('\n\n---\n\n');
}
