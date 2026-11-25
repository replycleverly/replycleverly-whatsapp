import "server-only";

import { and, asc, eq, inArray } from "drizzle-orm";

import { getDb, isDbConfigured } from "@/lib/db";
import {
  conversationAgents,
  conversations,
  conversationStatusEvents,
  userProfile,
} from "@/lib/db/schema";
import { resolveAgentDisplayName } from "@/lib/conversations/format";
import {
  CONVERSATION_TIMELINE_FIXED_LABELS,
  conversationRatedLabel,
  conversationReleasedLabel,
  conversationStatusEventLabel,
  conversationTookOverLabel,
  normalizeStatusEventSource,
} from "@/lib/conversations/status-event-labels";
import { getChannelLabel, normalizeChannel } from "@/lib/conversations/format";
import type { ConversationTimelineEntry } from "@/lib/conversations/types";
import { validateRequestedTeamId } from "@/lib/team/validation";

/**
 * The Activity timeline: everything that happened to one conversation, in order.
 *
 * The history is spread over three writers, none of which is the whole story —
 * so this merges rather than moves anything:
 *
 *   conversations              when it started, and the CSAT columns
 *   conversation_agents        one row per custody period (took over / released)
 *   conversation_status_events escalations, timeouts, closes and reopens
 *
 * Deliberately per-conversation and fetched only for the OPEN one. The inbox
 * list loads ~30 conversations at a time and none of this is needed to render
 * that list; loading it for all of them would be three more joins per keystroke
 * of the filter for a panel showing one.
 *
 * Labels are resolved here, not in the client, so the wording lives in one
 * tested place (status-event-labels.ts) shared with the in-thread markers.
 */
export async function getConversationTimeline(
  teamId: string,
  conversationId: string,
): Promise<ConversationTimelineEntry[]> {
  if (!isDbConfigured()) return [];

  const teamScope = await validateRequestedTeamId(teamId);
  if (!teamScope.ok) return [];

  const db = getDb();

  // Team-scoped: the conversation id alone must never be enough to read another
  // tenant's history, and this is the only place the scope is checked.
  const [conversation] = await db
    .select({
      id: conversations.id,
      channel: conversations.channel,
      createdAt: conversations.createdAt,
      csatRequestedAt: conversations.csatRequestedAt,
      csatRating: conversations.csatRating,
      csatRatedAt: conversations.csatRatedAt,
    })
    .from(conversations)
    .where(
      and(
        eq(conversations.id, conversationId),
        eq(conversations.teamId, teamScope.teamId),
      ),
    )
    .limit(1);

  if (!conversation) return [];

  const [ownershipRows, statusRows] = await Promise.all([
    db
      .select({
        id: conversationAgents.id,
        agentId: conversationAgents.agentId,
        assignedBy: conversationAgents.assignedBy,
        assignedAt: conversationAgents.assignedAt,
        unassignedAt: conversationAgents.unassignedAt,
        escalationReason: conversationAgents.escalationReason,
      })
      .from(conversationAgents)
      .where(eq(conversationAgents.conversationId, conversationId))
      .orderBy(asc(conversationAgents.assignedAt)),
    db
      .select({
        id: conversationStatusEvents.id,
        status: conversationStatusEvents.status,
        source: conversationStatusEvents.source,
        actorId: conversationStatusEvents.actorId,
        createdAt: conversationStatusEvents.createdAt,
      })
      .from(conversationStatusEvents)
      .where(eq(conversationStatusEvents.conversationId, conversationId))
      .orderBy(asc(conversationStatusEvents.createdAt)),
  ]);

  // One lookup for every person named anywhere in the timeline — an agent who
  // resolved a conversation need not appear in its ownership rows, and vice
  // versa, so neither set alone covers the names this needs.
  const namesById = await loadDisplayNames([
    ...ownershipRows.flatMap((row) => [row.agentId, row.assignedBy]),
    ...statusRows.map((row) => row.actorId),
  ]);

  const entries: ConversationTimelineEntry[] = [
    {
      id: `started:${conversation.id}`,
      kind: "started",
      atISO: toISO(conversation.createdAt),
      label: CONVERSATION_TIMELINE_FIXED_LABELS.started,
      detail: getChannelLabel(normalizeChannel(conversation.channel)),
    },
  ];

  for (const row of ownershipRows) {
    const agentName = namesById.get(row.agentId) ?? null;

    entries.push({
      id: `took_over:${row.id}`,
      kind: "took_over",
      atISO: toISO(row.assignedAt),
      label: conversationTookOverLabel({
        agentName,
        assignedByName: row.assignedBy
          ? (namesById.get(row.assignedBy) ?? null)
          : null,
        selfAssigned: row.assignedBy == null || row.assignedBy === row.agentId,
      }),
      // Why it reached a human at all, snapshotted onto the row when they took
      // it. Absent for a conversation nobody escalated.
      detail: row.escalationReason,
    });

    if (row.unassignedAt) {
      entries.push({
        id: `released:${row.id}`,
        kind: "released",
        atISO: toISO(row.unassignedAt),
        label: conversationReleasedLabel(agentName),
        detail: null,
      });
    }
  }

  for (const row of statusRows) {
    const entry = mapStatusRow(row, namesById);
    if (entry) entries.push(entry);
  }

  if (conversation.csatRequestedAt) {
    entries.push({
      id: `csat_requested:${conversation.id}`,
      kind: "csat_requested",
      atISO: toISO(conversation.csatRequestedAt),
      label: CONVERSATION_TIMELINE_FIXED_LABELS.csat_requested,
      detail: null,
    });
  }

  // csat_rated_at can be null on rows rated before that column existed; the
  // rating itself is what matters, so fall back to the request time rather than
  // dropping the entry.
  if (conversation.csatRating != null) {
    entries.push({
      id: `csat_rated:${conversation.id}`,
      kind: "csat_rated",
      atISO: toISO(conversation.csatRatedAt ?? conversation.csatRequestedAt),
      label: conversationRatedLabel(conversation.csatRating),
      detail: null,
    });
  }

  // Oldest first, matching the thread above it. Ties keep insertion order, which
  // puts the conversation's start before anything that happened at the same
  // instant.
  return entries.sort(
    (a, b) => new Date(a.atISO).getTime() - new Date(b.atISO).getTime(),
  );
}

type StatusRow = {
  id: string;
  status: string;
  source: string;
  actorId: string | null;
  createdAt: Date;
};

function mapStatusRow(
  row: StatusRow,
  namesById: Map<string, string>,
): ConversationTimelineEntry | null {
  const atISO = toISO(row.createdAt);
  const actorName = row.actorId
    ? (namesById.get(row.actorId) ?? null)
    : null;

  switch (row.status) {
    case "escalated":
      return {
        id: `escalated:${row.id}`,
        kind: "escalated",
        atISO,
        label: CONVERSATION_TIMELINE_FIXED_LABELS.escalated,
        detail: null,
      };
    case "timed_out":
      return {
        id: `timed_out:${row.id}`,
        kind: "timed_out",
        atISO,
        label: CONVERSATION_TIMELINE_FIXED_LABELS.timed_out,
        detail: null,
      };
    case "resolved":
    case "reopened":
      return {
        id: `${row.status}:${row.id}`,
        kind: row.status,
        atISO,
        // Same wording as the in-thread marker, from the same helper.
        label: conversationStatusEventLabel({
          status: row.status,
          source: normalizeStatusEventSource(row.source),
          actorName,
        }),
        detail: null,
      };
    // A status a later build writes: skipped rather than rendered as a blank
    // row. The rest of the timeline is still correct without it.
    default:
      return null;
  }
}

async function loadDisplayNames(
  ids: (string | null)[],
): Promise<Map<string, string>> {
  const unique = [...new Set(ids.filter((id): id is string => id != null))];
  if (unique.length === 0) return new Map();

  const rows = await getDb()
    .select({
      id: userProfile.id,
      displayName: userProfile.displayName,
      emailId: userProfile.emailId,
    })
    .from(userProfile)
    .where(inArray(userProfile.id, unique));

  return new Map(rows.map((row) => [row.id, resolveAgentDisplayName(row)]));
}

function toISO(value: Date | string | null): string {
  return value ? new Date(value).toISOString() : new Date(0).toISOString();
}
