import {
	DEFAULT_AGENT_ASSIGNMENT_CHECK_INTERVAL_SECONDS,
	DEFAULT_AGENT_ASSIGNMENT_TIMEOUT_MINUTES,
} from '../lib/constants/chat-room.constants';
import type { GroupedTeamWithPlanLimit } from '../lib/types/chat-room.types';

export type AgentAssignmentConfig = {
	timeoutMinutes: number;
	checkIntervalSeconds: number;
};

function parseRuntimeConfig(runtime: GroupedTeamWithPlanLimit['agent_runtime_config']): Record<string, unknown> | null {
	if (!runtime) {
		return null;
	}
	if (typeof runtime === 'object' && !Array.isArray(runtime)) {
		return runtime as Record<string, unknown>;
	}
	return null;
}

function positiveInt(value: unknown, fallback: number): number {
	if (typeof value === 'number' && Number.isFinite(value) && value > 0) {
		return Math.floor(value);
	}
	if (typeof value === 'string' && value.trim() !== '') {
		const parsed = Number.parseInt(value, 10);
		if (Number.isFinite(parsed) && parsed > 0) {
			return parsed;
		}
	}
	return fallback;
}

export function getAgentAssignmentConfig(teamConfig: GroupedTeamWithPlanLimit | null): AgentAssignmentConfig {
	// Admin-set assignment tuning lives in agent_runtime_config (same snake_case
	// keys as before the ai_config decommission).
	const config = parseRuntimeConfig(teamConfig?.agent_runtime_config ?? null);
	return {
		timeoutMinutes: positiveInt(config?.agent_assignment_timeout_minutes, DEFAULT_AGENT_ASSIGNMENT_TIMEOUT_MINUTES),
		checkIntervalSeconds: positiveInt(config?.agent_assignment_check_interval_seconds, DEFAULT_AGENT_ASSIGNMENT_CHECK_INTERVAL_SECONDS),
	};
}
