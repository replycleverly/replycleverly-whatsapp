import { z } from 'zod';
/** Lightweight DeepSeek model for unified intent classification and enrichment. */
export const INTENT_ENGINE_DEEPSEEK_MODEL = 'deepseek-v4-flash';

/**
 * OpenAI model used when DeepSeek is unreachable. Overridable per environment
 * with the OPENAI_INTENT_MODEL var, so the model can be changed (or downgraded
 * on cost) without a deploy of this file.
 *
 * The default is the cheapest general model that supports JSON mode, which is
 * all this engine needs: the work is classification against a fixed schema, not
 * open-ended generation. It only ever runs when the primary is down, so its
 * cost is a rounding error next to DeepSeek's.
 */
export const INTENT_ENGINE_OPENAI_MODEL = 'gpt-4.1-nano';

/**
 * Per-provider request budgets.
 *
 * The primary is given less than the old single 10s allowance so that a
 * failover still answers inside a wait a customer will tolerate: 7s + 6s plus
 * overhead, against the 15s total the caller allows (see chat-room.ts). Tuning
 * one of these means re-checking that total — a fallback that is aborted by the
 * outer signal before it can answer is the same as having no fallback.
 */
export const INTENT_ENGINE_PRIMARY_TIMEOUT_MS = 7_000;
export const INTENT_ENGINE_FALLBACK_TIMEOUT_MS = 6_000;

/**
 * Total budget the caller allows for the whole chain (chat-room.ts).
 *
 * Must stay >= primary + fallback, plus a little for the hop between them:
 * anything less aborts the fallback mid-flight and silently undoes the
 * failover. Only a failing primary ever reaches this; a healthy turn answers
 * inside the primary budget.
 */
export const INTENT_ENGINE_TOTAL_BUDGET_MS = INTENT_ENGINE_PRIMARY_TIMEOUT_MS + INTENT_ENGINE_FALLBACK_TIMEOUT_MS + 2_000;

/** Chat-completions endpoints. DeepSeek implements OpenAI's API shape. */
export const DEEPSEEK_CHAT_COMPLETIONS_URL = 'https://api.deepseek.com/chat/completions';
export const OPENAI_CHAT_COMPLETIONS_URL = 'https://api.openai.com/v1/chat/completions';

/** Minimum model confidence required before triggering human assignment. */
export const ESCALATION_CONFIDENCE_THRESHOLD = 0.75;

/**
 * Turn classifications.
 *
 * `enriched` is the ONLY type that carries a question to the answer engine —
 * every other type answers the customer directly from its own `response` and
 * never reaches retrieval. Keep this list, VALID_ENRICHMENT_TYPES and the
 * `# Classification` section of the intent prompt in sync: a value the prompt
 * does not name is a value the model has to guess at, and a guess is silently
 * discarded (see parseEnrichmentResult's salvage path).
 *
 * `passthrough` is INTERNAL — the model never emits it and the prompt never
 * mentions it. It is what an unrecognised-but-well-formed turn is salvaged as,
 * so its reply survives instead of the raw message being dumped into retrieval.
 */
const intentTypeSchema = z.enum(['greeting', 'offensive', 'irrelevant', 'enriched', 'contact_info', 'passthrough']);

export const conversationTurnResultSchema = z.object({
	updated_summary: z.string(),
	type: intentTypeSchema,
	response: z.string().nullable(),
	rewritten_question: z.string().nullable(),
	is_broad: z.boolean(),
	content_type: z.string().nullable(),
	/** True when the subject changed from the previous customer turn (spec §3).
	 *  A false new_topic costs one extra retrieval (cheap); a false follow_up
	 *  causes the context-stickiness bug (expensive) — so when unsure, prefer true. */
	topic_changed: z.boolean().optional(),
	/** Key nouns/qualifiers in the message (day, price, age, quantity, location) —
	 *  e.g. ["weekday","offer"]. Feeds keyword retrieval + telemetry. */
	entities: z.array(z.string()).optional(),
	should_escalate: z.boolean(),
	confidence: z.number().min(0).max(1),
	reason: z.string(),
	/** The customer asked to be put through to a person. Such requests always
	 *  route to a human agent, regardless of the owner's no-answer fallback mode
	 *  (collect/decline/custom) — see chat-room.ts.
	 *
	 *  Set by TWO detectors: the deterministic "talk to a human" keyword shortcut
	 *  (utils/escalation-detector.ts → isExplicitAgentRequest), and the intent
	 *  engine itself, which reads meaning and so catches the misspellings and
	 *  non-English phrasings the keyword path cannot. Absent/false for
	 *  escalations the model judged on other grounds, which the fallback mode
	 *  governs. */
	explicit_agent_request: z.boolean().optional(),
	/** True when the escalation was judged from customer BEHAVIOUR rather than an
	 *  unanswerable question: an intent to complain or escalate ("I will
	 *  complain", "I'm reporting you"), a legal/regulatory/media threat, or
	 *  sustained anger. These bypass the owner's no-answer fallback mode (like an
	 *  explicit agent request) AND always leave a ticket behind, so a complaint is
	 *  never resolved off the record. Only produced when the business has
	 *  "Detect complaints and frustration" enabled. */
	behaviour_escalation: z.boolean().optional(),
	/** Only alongside behaviour_escalation: true when the customer has said THAT
	 *  they want to complain but not yet WHAT went wrong ("I want to complain").
	 *  With nobody available to take the chat, the AI asks what happened before
	 *  filing, so the ticket carries the complaint itself — the team reads it
	 *  before calling the customer back. Absent/false files straight away. */
	complaint_needs_details: z.boolean().optional(),
	/** Only alongside behaviour_escalation: what went wrong, as the customer has
	 *  described it anywhere in the conversation — not just this message, which is
	 *  often only "I want to complain". Filed as the ticket's complaint text.
	 *  Absent while the customer has not said what the problem is. */
	complaint_details: z.string().optional(),
	/** Which escalation topics the message hit — the business's configured trigger
	 *  words when the model matched their MEANING, plus generic labels such as
	 *  "legal threat" or "complaint intent". Recorded on the ticket. */
	escalation_topics: z.array(z.string()).optional(),
	/** Contact details the CUSTOMER provided in THIS message (name/email/phone),
	 *  extracted by the intent engine so they can be persisted before the answer
	 *  prompt is built. null/absent when the customer volunteered nothing. */
	collected_contact: z
		.object({
			name: z.string().nullable().optional(),
			email: z.string().nullable().optional(),
			phone: z.string().nullable().optional(),
		})
		.nullable()
		.optional(),
	/** What the customer wants done about an APPOINTMENT, read from meaning —
	 *  only asked for (and only present) when the business has booking switched
	 *  on. The chat worker routes a non-null value into the booking flow, which
	 *  fetches real availability / the customer's real bookings; the model never
	 *  states a time itself. `day` is the day or week the customer named, in
	 *  plain English ("tomorrow", "Monday", "next week", "Monday next week"). */
	booking: z
		.object({
			intent: z.enum(['new', 'check', 'reschedule', 'cancel']),
			day: z.string().nullable().optional(),
		})
		.nullable()
		.optional(),
	/** One-sentence escalation handoff note for a human agent; null when not escalating. */
	// summary: z.string().nullable(),
	/** Token usage of the DeepSeek call (absent for keyword shortcuts) — recorded in the credit ledger. */
	usage: z
		.object({
			inputTokens: z.number(),
			outputTokens: z.number(),
		})
		.optional(),
	/** Model id that produced this turn (absent for keyword shortcuts). */
	model: z.string().optional(),
	/** INTERNAL. Set when the parser could salvage nothing from the model's
	 *  output and fell back to treating the raw customer message as the question.
	 *  Such a turn carries no classification and no escalation signal — it is a
	 *  provider failure wearing the shape of a result, which is why the engine
	 *  treats it as "did not answer" and tries the next provider. Never produced
	 *  by a model; never read outside the intent engine. */
	parse_failed: z.boolean().optional(),
	/** Which intent engine answered — 'openai' means DeepSeek was unreachable
	 *  and the fallback carried the turn. Recorded on the credit ledger
	 *  (ai_family) so a period spent on the backup is visible after the fact,
	 *  not just in the logs. Absent for keyword shortcuts (no model ran). */
	provider: z.enum(['deepseek', 'openai']).optional(),
});
