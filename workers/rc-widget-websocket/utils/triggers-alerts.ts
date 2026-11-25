import type { SupabaseClient } from '@supabase/supabase-js';
import { createLogger } from './logger';

const log = createLogger('triggers_alerts');

/**
 * Per-team "Triggers & Alerts" settings, configured in the dashboard
 * (Customer Service → step 1) and stored on
 * teams.customer_service_config.triggersAlerts.
 *
 * Mirrors the dashboard's CustomerServiceConfig["triggersAlerts"]
 * (lib/ai-setup/types.ts) and its defaults — keep the two in sync. Only the
 * fields the worker acts on are modelled here.
 */
export type TriggersAlertsConfig = {
	/** Words/phrases that force immediate escalation before any LLM runs. */
	triggerWords: string[];
	/**
	 * "Detect complaints and frustration": lets the intent engine escalate on
	 * customer BEHAVIOUR ("I will complain", "I'm reporting you to the
	 * regulator", sustained anger) rather than only on literal trigger words.
	 * Such an escalation always raises a ticket AND routes to a human.
	 */
	frustrationEscalation: boolean;
	/** Insert a dashboard/bell alert row when a ticket is auto-created. */
	dashboardAlertsEnabled: boolean;
	/** Email the configured recipients when a ticket is auto-created. */
	emailAlertsEnabled: boolean;
	/** How many internal recipients are configured (addresses stay server-side). */
	alertRecipientCount: number;
};

/**
 * Defaults must match defaultCustomerServiceConfig() in the dashboard, EXCEPT
 * triggerWords: a team whose config is missing/unreadable gets no deterministic
 * escalation rather than inheriting the dashboard's sample words.
 */
const DEFAULTS: TriggersAlertsConfig = {
	triggerWords: [],
	frustrationEscalation: true,
	dashboardAlertsEnabled: true,
	emailAlertsEnabled: true,
	alertRecipientCount: 0,
};

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function readBoolean(raw: unknown, fallback: boolean): boolean {
	return typeof raw === 'boolean' ? raw : fallback;
}

/** Parse a raw teams.customer_service_config value into TriggersAlertsConfig. */
export function parseTriggersAlertsConfig(raw: unknown): TriggersAlertsConfig {
	const config = isRecord(raw) ? raw : {};
	const triggersAlerts = isRecord(config.triggersAlerts) ? config.triggersAlerts : {};

	const triggerWords = Array.isArray(triggersAlerts.triggerWords)
		? triggersAlerts.triggerWords.filter((word): word is string => typeof word === 'string' && word.trim().length > 0)
		: DEFAULTS.triggerWords;

	const recipients = Array.isArray(triggersAlerts.alertRecipients)
		? triggersAlerts.alertRecipients.filter((email): email is string => typeof email === 'string' && email.trim().length > 0)
		: [];

	return {
		triggerWords,
		frustrationEscalation: readBoolean(triggersAlerts.frustrationEscalation, DEFAULTS.frustrationEscalation),
		dashboardAlertsEnabled: readBoolean(triggersAlerts.dashboardAlertsEnabled, DEFAULTS.dashboardAlertsEnabled),
		emailAlertsEnabled: readBoolean(triggersAlerts.emailAlertsEnabled, DEFAULTS.emailAlertsEnabled),
		alertRecipientCount: recipients.length,
	};
}

/**
 * Read teams.customer_service_config → triggersAlerts for a team.
 *
 * Never throws: on any failure the caller gets DEFAULTS, which keeps the
 * existing behaviour (dashboard alert on, no trigger words) rather than
 * dropping the escalation entirely.
 */
export async function getTriggersAlertsConfig(supabase: SupabaseClient, teamId: string): Promise<TriggersAlertsConfig> {
	if (!teamId) return { ...DEFAULTS };
	try {
		const { data, error } = await supabase.from('teams').select('customer_service_config').eq('id', teamId).maybeSingle();
		if (error || !data) {
			if (error) log.error('read_customer_service_config_failed', { teamId, error });
			return { ...DEFAULTS };
		}
		return parseTriggersAlertsConfig(data.customer_service_config);
	} catch (error) {
		log.error('lookup_failed', { teamId, error });
		return { ...DEFAULTS };
	}
}
