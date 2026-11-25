import { queryPgRead } from './pg';
import { createLogger } from './logger';

const log = createLogger('group_routing');

type GroupCriteriaRow = {
	id: string;
	display_name: string;
	channels: string[] | null;
	label_ids: string[] | null;
};

type ConversationRoutingRow = {
	channel: string | null;
	metadata: unknown;
};

/** Read the applied label ids from a conversation's metadata JSON. */
function labelIdsFromMetadata(metadata: unknown): string[] {
	if (typeof metadata === 'object' && metadata !== null && Array.isArray((metadata as { labels?: unknown }).labels)) {
		return ((metadata as { labels: unknown[] }).labels).filter((value): value is string => typeof value === 'string');
	}
	return [];
}

/**
 * Pick the agent group that should handle an escalation, from the
 * conversation's channel and applied labels (deterministic — no AI):
 *  - a group is a candidate when it is active, has at least one criterion,
 *    and every criterion it defines matches (channel ∈ channels; at least
 *    one label ∈ label_ids)
 *  - the most specific match wins (channel+label beats a single criterion),
 *    ties broken by display name
 *  - groups with no criteria are manual-only and never auto-picked
 *
 * Best-effort: returns null on any failure so escalation is never blocked;
 * a null group routes to the whole team pool.
 */
export async function resolveEscalationGroup(env: Env, input: { teamId: string; conversationId: string }): Promise<string | null> {
	try {
		const conversationResult = await queryPgRead<ConversationRoutingRow>(
			env,
			`SELECT channel, metadata FROM conversations WHERE id = $1 AND team_id = $2 LIMIT 1`,
			[input.conversationId, input.teamId],
		);
		const conversation = conversationResult?.rows?.[0];
		if (!conversation) return null;

		const groupsResult = await queryPgRead<GroupCriteriaRow>(
			env,
			`SELECT id, display_name, channels, label_ids
			 FROM agent_groups
			 WHERE team_id = $1 AND is_active = true`,
			[input.teamId],
		);

		const channel = conversation.channel ?? null;
		const labelSet = new Set(labelIdsFromMetadata(conversation.metadata));

		const scored = (groupsResult?.rows ?? [])
			.map((group) => {
				const channels = group.channels ?? [];
				const labelIds = group.label_ids ?? [];
				const hasChannels = channels.length > 0;
				const hasLabels = labelIds.length > 0;
				if (!hasChannels && !hasLabels) return null; // manual-only
				if (hasChannels && (channel === null || !channels.includes(channel))) return null;
				if (hasLabels && !labelIds.some((id) => labelSet.has(id))) return null;
				return {
					id: group.id,
					displayName: group.display_name,
					score: (hasChannels ? 1 : 0) + (hasLabels ? 1 : 0),
				};
			})
			.filter((entry): entry is NonNullable<typeof entry> => entry !== null)
			.sort((a, b) => b.score - a.score || a.displayName.localeCompare(b.displayName));

		return scored[0]?.id ?? null;
	} catch (error) {
		log.error('resolve_escalation_group_failed', { error });
		return null;
	}
}
