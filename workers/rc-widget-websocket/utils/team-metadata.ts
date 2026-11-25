import type { GroupedTeamWithPlanLimit } from '../lib/types/chat-room.types';
import { createLogger } from './logger';

const log = createLogger('team_metadata');

/** Sentinel key for the synthetic "Others" industry option (see the dashboard's OTHER_INDUSTRY_KEY). */
const OTHER_INDUSTRY_KEY = 'other';

/**
 * The industry name to feed the model / intent engine from teams.business_industry.
 * For the "Others" option the stored displayName is the useless literal "Others",
 * so the owner's free-text `customLabel` is used instead. Returns null when there
 * is no meaningful label (mirrors the dashboard's resolveIndustryLabel).
 */
export function resolveBusinessIndustryLabel(
	businessIndustry: { key: string; displayName: string; customLabel?: string } | null | undefined,
): string | null {
	if (!businessIndustry) return null;
	if (businessIndustry.key === OTHER_INDUSTRY_KEY) {
		const custom = businessIndustry.customLabel?.trim();
		return custom ? custom : null;
	}
	return businessIndustry.displayName?.trim() || businessIndustry.key || null;
}

export { isAiChannelEnabled, isCommentAiEnabled } from './ai-channel-toggles';

/**
 * Voice Only agent (teams.ai_agent_type = 'VOICE') — the AI answers by call
 * and never in text. Callers must pair this with the same `ai_voice_enabled`
 * plan check the widget config applies, so both layers agree on exactly when
 * typing is off; see isTextEnabledForScript in routes/widget-config.ts.
 */
export function isVoiceOnlyAgent(teamConfig: GroupedTeamWithPlanLimit | null): boolean {
	const agentType = teamConfig?.ai_agent_type;
	return typeof agentType === 'string' && agentType.trim().toUpperCase() === 'VOICE';
}

function getTeamMetadataStub(env: Pick<Env, 'TEAM_METADATA'>, teamId: string) {
	const namespace = env.TEAM_METADATA;
	if (!namespace) {
		return null;
	}
	return namespace.get(namespace.idFromName(teamId));
}

/**
 * Get the team config from the metadata DO
 * @param env - The environment variables
 * @param teamId - The team ID
 * @returns - The team config
 */
export async function getTeamConfigFromMetadataDO(
	env: Pick<Env, 'TEAM_METADATA'>,
	teamId: string,
): Promise<GroupedTeamWithPlanLimit | null> {
	const stub = getTeamMetadataStub(env, teamId);
	if (!stub) {
		return null;
	}

	log.info('metadata_refresh_started', { teamId });
	const setMetadataStart = Date.now();
	const loadRes = await stub.fetch(new Request(`https://metadata.internal/set-metadata?team_id=${teamId}`, { method: 'POST' }));
	log.info('metadata_set', { teamId, durationMs: Date.now() - setMetadataStart });
	if (!loadRes.ok) {
		log.error('load_team_config_failed', { teamId, body: await loadRes.text() });
		return null;
	}

	const getMetadataStart = Date.now();
	const res = await stub.fetch(new Request(`https://metadata.internal/get-metadata?team_id=${teamId}`, { method: 'GET' }));
	log.info('metadata_fetched', { teamId, durationMs: Date.now() - getMetadataStart });
	if (!res.ok) {
		log.error('get_team_config_failed', { teamId, body: await res.text() });
		return null;
	}

	const body = (await res.json()) as { teamConfig?: GroupedTeamWithPlanLimit | null };
	return body.teamConfig ?? null;
}

/**
 * Get allowed knowledge content types for a team from the metadata DO cache.
 */
export async function getAllowedContentTypesFromMetadataDO(env: Pick<Env, 'TEAM_METADATA'>, teamId: string): Promise<string[]> {
	const stub = getTeamMetadataStub(env, teamId);
	if (!stub) {
		return [];
	}

	const res = await stub.fetch(new Request(`https://metadata.internal/get-allowed-content-types?team_id=${teamId}`, { method: 'GET' }));
	if (!res.ok) {
		log.error('get_allowed_content_types_failed', { teamId, body: await res.text() });
		return [];
	}

	const body = (await res.json()) as { allowedContentTypes?: string[] };
	const allowedContentTypes = body.allowedContentTypes ?? [];
	return Array.from(new Set(allowedContentTypes.map((type) => type.trim().toLowerCase()).filter((type) => type.trim() !== '')));
}
