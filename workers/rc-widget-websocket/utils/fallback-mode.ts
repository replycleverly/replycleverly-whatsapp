import type { GroupedTeamWithPlanLimit } from '../lib/types/chat-room.types';

/**
 * Owner's "When No Information is Available" choice from the AI Agent wizard,
 * stored in teams.agent_behaviour_config.behaviour_on_no_information. It governs
 * what the widget does when the AI cannot handle a message on its own (the
 * structural signal for that is the intent engine's escalation decision — see
 * chat-room.ts). The prompt wording for each mode is applied separately in
 * gemini-templates.ts.
 */
export type FallbackMode = 'escalate_to_human' | 'create_ticket' | 'decline_politely' | 'custom_response';

const FALLBACK_MODES: readonly FallbackMode[] = ['escalate_to_human', 'create_ticket', 'decline_politely', 'custom_response'];

/** Default when the config is missing/legacy — mirrors the wizard default and the
 *  historical behaviour (route to a human, ticket on wait-timeout). */
export const DEFAULT_FALLBACK_MODE: FallbackMode = 'escalate_to_human';

/**
 * Read the owner's fallback mode off the team config, defaulting to
 * 'escalate_to_human'. Defensive: agent_behaviour_config is untyped jsonb from
 * the metadata DO cache.
 */
export function resolveFallbackMode(team: Pick<GroupedTeamWithPlanLimit, 'agent_behaviour_config'> | null | undefined): FallbackMode {
	const raw = team?.agent_behaviour_config?.behaviour_on_no_information;
	return typeof raw === 'string' && (FALLBACK_MODES as readonly string[]).includes(raw) ? (raw as FallbackMode) : DEFAULT_FALLBACK_MODE;
}

/**
 * Whether a turn the answer engine has just replied to must raise a ticket.
 *
 * "Create a ticket" is the owner's answer to "what happens when the AI has no
 * answer" — but the escalation branch in chat-room.ts only sees the intent
 * engine's verdict, which is formed BEFORE retrieval runs and therefore knows
 * nothing about what the knowledge base actually holds. A question the intent
 * engine happily passed through, and which retrieval then failed to cover, used
 * to end with the AI apologising and nobody being told. This is that second
 * gate, applied after the reply is generated.
 *
 * The answer model's own report (`noAnswer`, from gemini-prompts.ts
 * `no_answer`) decides it whenever the model gives one. It wrote the reply, so
 * it is the only judge of whether that reply answered anything — and the only
 * signal that works in every retrieval mode, including the unscored whole-KB
 * dump where chunks are always "found" and relevance is judged nowhere else.
 *
 * `sufficiency === 'insufficient'` (retrieval returned nothing usable at all —
 * sufficiency.ts) is the BACKSTOP for a turn the model reported nothing for: an
 * unparsable generation, or a model that ignored the field. It deliberately
 * does not override a model that said it answered, or the first empty-KB
 * greeting handled while the intent engine is down would file a ticket about
 * someone saying hello.
 *
 * `hasQuestion` gates both: a greeting or a bare "sara@example.com" scores
 * badly against any knowledge base, and filing a ticket because nobody could
 * answer a question the customer never asked is noise, not custody.
 */
export function shouldRaiseNoAnswerTicket(input: {
	fallbackMode: FallbackMode;
	/** The answer model's `no_answer` flag; null when it did not report one. */
	noAnswer: boolean | null;
	/** Retrieval verdict for the turn (utils/sufficiency.ts). */
	sufficiency: 'sufficient' | 'partial' | 'insufficient';
	/** Whether the turn carried a question at all. */
	hasQuestion: boolean;
}): boolean {
	if (input.fallbackMode !== 'create_ticket') return false;
	if (!input.hasQuestion) return false;
	if (input.noAnswer !== null) return input.noAnswer;
	return input.sufficiency === 'insufficient';
}
