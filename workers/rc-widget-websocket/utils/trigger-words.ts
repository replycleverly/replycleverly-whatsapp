import { getTriggersAlertsConfig } from './triggers-alerts';
import type { SupabaseClient } from '@supabase/supabase-js';

/**
 * Deterministic escalation trigger words, configured per team in the
 * dashboard (Customer Service → Triggers & alerts) and stored on
 * teams.customer_service_config.triggersAlerts.triggerWords.
 *
 * These are a guarantee, not a heuristic: a matching customer message must
 * escalate to a human before any LLM runs. The matcher mirrors the dashboard
 * app's lib/customer-service/escalation.ts (case-insensitive substring).
 */

/**
 * Read teams.customer_service_config → triggersAlerts.triggerWords.
 * Thin wrapper over getTriggersAlertsConfig so the whole block is parsed in one
 * place (utils/triggers-alerts.ts).
 */
export async function getEscalationTriggerWords(supabase: SupabaseClient, teamId: string): Promise<string[]> {
	const config = await getTriggersAlertsConfig(supabase, teamId);
	return config.triggerWords;
}

/** Trigger words contained in the message (case-insensitive substring). */
export function matchTriggerWords(message: string, triggerWords: string[]): string[] {
	const normalizedMessage = (message ?? '').toLowerCase();
	if (!normalizedMessage) return [];
	return triggerWords
		.map((word) => word.trim())
		.filter((word) => word.length > 0)
		.filter((word) => normalizedMessage.includes(word.toLowerCase()));
}
