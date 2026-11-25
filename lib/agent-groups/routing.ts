import "server-only";

import { and, eq } from "drizzle-orm";

import { getDb } from "@/lib/db";
import { agentGroups, conversations } from "@/lib/db/schema";

type GroupCriteria = {
  id: string;
  displayName: string;
  channels: string[];
  labelIds: string[];
};

/**
 * Pick the agent group that should handle a conversation, from the
 * conversation's channel and applied labels (conversations.metadata.labels).
 *
 * Deterministic rules:
 *  - a group is a candidate when it is active, has at least one criterion,
 *    and every criterion it defines matches (channel ∈ channels; at least
 *    one label ∈ label_ids)
 *  - the most specific match wins (channel+label beats a single criterion),
 *    ties broken by display name
 *  - groups with no criteria are manual-only and never auto-picked
 *
 * Returns null when nothing matches — the escalation then goes to the whole
 * team pool. Callers should also spill over to the team pool when the
 * matched group has no eligible agents.
 */
export function matchGroup(
  groups: GroupCriteria[],
  channel: string | null,
  labelIds: string[],
): string | null {
  const labelSet = new Set(labelIds);

  const scored = groups
    .map((group) => {
      const hasChannels = group.channels.length > 0;
      const hasLabels = group.labelIds.length > 0;
      if (!hasChannels && !hasLabels) {
        return null; // manual-only
      }
      if (hasChannels && (channel === null || !group.channels.includes(channel))) {
        return null;
      }
      if (hasLabels && !group.labelIds.some((id) => labelSet.has(id))) {
        return null;
      }
      return {
        id: group.id,
        displayName: group.displayName,
        score: (hasChannels ? 1 : 0) + (hasLabels ? 1 : 0),
      };
    })
    .filter((entry): entry is NonNullable<typeof entry> => entry !== null)
    .sort(
      (a, b) =>
        b.score - a.score || a.displayName.localeCompare(b.displayName),
    );

  return scored[0]?.id ?? null;
}

/** Read the applied label ids from a conversation's metadata. */
export function labelIdsFromMetadata(metadata: unknown): string[] {
  if (
    typeof metadata === "object" &&
    metadata !== null &&
    Array.isArray((metadata as { labels?: unknown }).labels)
  ) {
    return ((metadata as { labels: unknown[] }).labels).filter(
      (value): value is string => typeof value === "string",
    );
  }
  return [];
}

/**
 * Resolve the routing group for a conversation (app-side escalation path).
 * Best-effort: any failure returns null so escalation is never blocked.
 */
export async function resolveGroupForConversation(
  teamId: string,
  conversationId: string,
): Promise<string | null> {
  try {
    const db = getDb();
    const [conversation] = await db
      .select({
        channel: conversations.channel,
        metadata: conversations.metadata,
      })
      .from(conversations)
      .where(
        and(eq(conversations.id, conversationId), eq(conversations.teamId, teamId)),
      )
      .limit(1);

    if (!conversation) {
      return null;
    }

    const groups = await db
      .select({
        id: agentGroups.id,
        displayName: agentGroups.displayName,
        channels: agentGroups.channels,
        labelIds: agentGroups.labelIds,
      })
      .from(agentGroups)
      .where(and(eq(agentGroups.teamId, teamId), eq(agentGroups.isActive, true)));

    return matchGroup(
      groups,
      conversation.channel ?? null,
      labelIdsFromMetadata(conversation.metadata),
    );
  } catch (error) {
    console.error("[agent-groups] resolveGroupForConversation failed", error);
    return null;
  }
}
