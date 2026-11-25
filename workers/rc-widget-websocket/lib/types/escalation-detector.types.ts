import { z } from 'zod';
import { conversationTurnResultSchema } from '../constants/escalation-detector.constants';

export type ConversationTurnResult = z.infer<typeof conversationTurnResultSchema>;

export type ConversationTurnInput = {
	currentMessage: string;
	conversationSummary: string;
	/**
	 * The few messages right before `currentMessage`, oldest first (see
	 * utils/intent-context.ts). They show what a short reply is answering — the
	 * summary alone cannot, and "thats it." after "Is there anything else I can
	 * help you with?" reads as a new request without it. Absent/empty = the
	 * prompt is exactly what it was.
	 */
	recentMessages?: { role: 'customer' | 'assistant' | 'agent' | 'notice'; content: string }[];
	botName?: string | null;
	businessDescription?: string | null;
	businessIndustry?: string | null;
	allowedContentTypes?: string[];
	questionEnrichPromptOverride?: string | null;
	teamName?: string | null;
	/**
	 * The business's configured trigger words, handed to the model as escalation
	 * TOPICS rather than literal strings — the deterministic matcher has already
	 * run and missed, so this is what catches "I will complain" when the list only
	 * holds "complaint". Empty/absent = generic behaviour rules only.
	 */
	escalationTopics?: string[];
	/**
	 * "Detect complaints and frustration" (triggersAlerts.frustrationEscalation).
	 * When false the escalation section is left out of the prompt entirely, so the
	 * business gets literal trigger-word matching and nothing else.
	 */
	behaviourDetectionEnabled?: boolean;
	/**
	 * The business takes appointments (teams.is_booking_enabled). When true the
	 * prompt gains the booking section and the `booking` output field; when
	 * false neither is mentioned, so a business without booking pays nothing
	 * for it and the model is never tempted to talk about appointments.
	 */
	bookingEnabled?: boolean;
};

export type TriggerEscalationAssignmentResult = { ok: true; agentId: string } | { ok: false; error: string; status: number };

export type ConversationEscalationState = {
	escalated: boolean;
	escalation_summary: string | null;
	escalation_reason: string | null;
	escalation_confidence: number | null;
	escalated_at: string | null;
};
