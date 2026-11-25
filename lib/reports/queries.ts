import "server-only";

import {
  and,
  asc,
  avg,
  count,
  desc,
  eq,
  gte,
  inArray,
  isNotNull,
  isNull,
  lt,
  or,
  sql,
} from "drizzle-orm";

import type { AnyPgColumn } from "drizzle-orm/pg-core";

import { getDb, isDbConfigured } from "@/lib/db";
import {
  contacts,
  tickets,
  reviews,
  campaigns,
  conversations,
  conversationLabels,
  conversationLabelAssignments,
  messages,
  userProfile,
  alerts,
  teams,
  userTeamAssignments,
} from "@/lib/db/schema";
import {
  getChannelLabel,
  normalizeChannel,
  readCsatRating,
  resolveAgentDisplayName,
} from "@/lib/conversations/format";

/**
 * A reporting window: inclusive `start`, exclusive `end` (null = open-ended,
 * i.e. "up to now"). Built from the page's ?range params by
 * `resolveDashboardRange`.
 */
export type ReportRange = { start: Date; end: Date | null };

/** `column` falls inside `range`; no condition when there is no range. */
function inRange(column: AnyPgColumn, range: ReportRange | undefined) {
  if (!range) return undefined;
  return and(
    gte(column, range.start),
    range.end ? lt(column, range.end) : undefined,
  );
}

export type DashboardReport = {
  contacts: number;
  conversations: number;
  openTickets: number;
  resolvedTickets: number;
  totalReviews: number;
  averageRating: number;
  campaigns: number;
  unreadAlerts: number;
  ticketsByStatus: { status: string; value: number }[];
};

export async function getDashboardReport(
  teamId: string,
  /** Counts only records created inside the window. */
  range?: ReportRange,
): Promise<DashboardReport> {
  const db = getDb();

  const [
    contactsRow,
    conversationsRow,
    openTicketsRow,
    resolvedTicketsRow,
    reviewsRow,
    campaignsRow,
    unreadAlertsRow,
    ticketsGrouped,
  ] = await Promise.all([
    db
      .select({ value: count() })
      .from(contacts)
      .where(
        and(
          eq(contacts.teamId, teamId),
          eq(contacts.isDeleted, false),
          inRange(contacts.createdAt, range),
        ),
      ),
    db
      .select({ value: count() })
      .from(conversations)
      .where(
        and(
          eq(conversations.teamId, teamId),
          inRange(conversations.createdAt, range),
        ),
      ),
    db
      .select({ value: count() })
      .from(tickets)
      .where(
        and(
          eq(tickets.teamId, teamId),
          eq(tickets.isDeleted, false),
          eq(tickets.status, "OPEN"),
          inRange(tickets.createdAt, range),
        ),
      ),
    db
      .select({ value: count() })
      .from(tickets)
      .where(
        and(
          eq(tickets.teamId, teamId),
          eq(tickets.isDeleted, false),
          eq(tickets.status, "RESOLVED"),
          inRange(tickets.createdAt, range),
        ),
      ),
    db
      .select({ value: count(), average: avg(reviews.rating) })
      .from(reviews)
      .where(
        and(
          eq(reviews.teamId, teamId),
          eq(reviews.isDeleted, false),
          inRange(reviews.createdAt, range),
        ),
      ),
    db
      .select({ value: count() })
      .from(campaigns)
      .where(
        and(
          eq(campaigns.teamId, teamId),
          eq(campaigns.isDeleted, false),
          inRange(campaigns.createdAt, range),
        ),
      ),
    db
      .select({ value: count() })
      .from(alerts)
      .where(and(eq(alerts.teamId, teamId), eq(alerts.isRead, false))),
    db
      .select({ status: tickets.status, value: count() })
      .from(tickets)
      .where(
        and(
          eq(tickets.teamId, teamId),
          eq(tickets.isDeleted, false),
          inRange(tickets.createdAt, range),
        ),
      )
      .groupBy(tickets.status),
  ]);

  return {
    contacts: contactsRow[0]?.value ?? 0,
    conversations: conversationsRow[0]?.value ?? 0,
    openTickets: openTicketsRow[0]?.value ?? 0,
    resolvedTickets: resolvedTicketsRow[0]?.value ?? 0,
    totalReviews: reviewsRow[0]?.value ?? 0,
    averageRating: Number(reviewsRow[0]?.average ?? 0),
    campaigns: campaignsRow[0]?.value ?? 0,
    unreadAlerts: unreadAlertsRow[0]?.value ?? 0,
    ticketsByStatus: ticketsGrouped.map((r) => ({
      status: r.status as string,
      value: r.value,
    })),
  };
}

/** The UTC calendar day a rating was given, as YYYY-MM-DD. */
function ratedDay(column: AnyPgColumn) {
  return sql<string>`to_char(${column} at time zone 'UTC', 'YYYY-MM-DD')`.as(
    "rated_day",
  );
}

export type CsatReport = {
  /** Number of captured 1–5 ratings (conversations + tickets combined). */
  total: number;
  /** Mean rating (1–5), 0 when none. */
  average: number;
  /** Distribution: count of ratings for each score 1..5 (index 0 = score 1). */
  distribution: { score: number; count: number }[];
  /** How many of the ratings came from each source. */
  bySource: { conversations: number; tickets: number };
  /** Per-channel split (conversations and tickets merged), busiest first. */
  byChannel: CsatChannelRow[];
  /**
   * Daily mean score per channel (keyed by channel key), continuous from the
   * first to the last rated day; null on a day a channel had no ratings.
   */
  trend: CsatTrendPoint[];
};

export type CsatTrendPoint = {
  /** UTC day, YYYY-MM-DD. */
  day: string;
  [channelKey: string]: number | string | null;
};

const CSAT_TREND_MAX_DAYS = 120;
const DAY_MS = 86_400_000;

export type CsatChannelRow = {
  key: string;
  label: string;
  total: number;
  /** Mean rating (1–5) for this channel. */
  average: number;
  /** Share of this channel's ratings that were 4★ or above (%, rounded). */
  satisfiedPct: number;
  /** Count of ratings for each score 1..5 (index 0 = score 1). */
  distribution: number[];
};

/**
 * Compute the CSAT report for a team from real captured ratings. Combines two
 * sources: conversation CSAT (conversations.csat_rating, asked in-chat on
 * resolve or after an idle AI chat) and ticket CSAT (tickets.csat_rating,
 * emailed on ticket resolve/close). Team-scoped. No fake data: only entries
 * that actually received a 1–5 rating are counted.
 *
 * Both sides are grouped in Postgres — each source returns at most five rows
 * (one per score) off a partial index, instead of streaming every conversation
 * to the app to be counted.
 */
export async function getCsatReport(
  teamId: string,
  /** Counts only ratings given inside the window. */
  range?: ReportRange,
  /** Narrows the headline numbers to one channel key; `byChannel` stays whole. */
  channelFilter?: string | null,
): Promise<CsatReport> {
  const empty: CsatReport = {
    total: 0,
    average: 0,
    distribution: [1, 2, 3, 4, 5].map((score) => ({ score, count: 0 })),
    bySource: { conversations: 0, tickets: 0 },
    byChannel: [],
    trend: [],
  };

  if (!isDbConfigured()) {
    return empty;
  }

  const db = getDb();
  const [conversationRows, ticketRows] = await Promise.all([
    db
      .select({
        channel: conversations.channel,
        rating: conversations.csatRating,
        day: ratedDay(conversations.csatRatedAt),
        value: count(),
      })
      .from(conversations)
      .where(
        and(
          eq(conversations.teamId, teamId),
          isNotNull(conversations.csatRating),
          inRange(conversations.csatRatedAt, range),
        ),
      )
      .groupBy(
        conversations.channel,
        conversations.csatRating,
        ratedDay(conversations.csatRatedAt),
      ),
    db
      .select({
        channel: tickets.channel,
        rating: tickets.csatRating,
        day: ratedDay(tickets.csatRatedAt),
        value: count(),
      })
      .from(tickets)
      .where(
        and(
          eq(tickets.teamId, teamId),
          eq(tickets.isDeleted, false),
          isNotNull(tickets.csatRating),
          inRange(tickets.csatRatedAt, range),
        ),
      )
      .groupBy(
        tickets.channel,
        tickets.csatRating,
        ratedDay(tickets.csatRatedAt),
      ),
  ]);

  const counts = new Map<number, number>([
    [1, 0],
    [2, 0],
    [3, 0],
    [4, 0],
    [5, 0],
  ]);

  let total = 0;
  let sum = 0;
  let fromConversations = 0;
  let fromTickets = 0;
  const channels = new Map<string, { label: string; counts: number[] }>();

  // channel key -> UTC day -> [sum of scores, number of ratings]
  const daily = new Map<string, Map<string, [number, number]>>();

  const tally = (
    rawChannel: string | null,
    rawRating: number | null,
    day: string,
    value: number,
  ): number | null => {
    const rating = readCsatRating(rawRating);
    if (rating < 1 || rating > 5) return null;
    // A ticket raised without a channel has nothing to attribute it to.
    const channel = rawChannel ? normalizeChannel(rawChannel) : null;
    const key = channel ?? "unknown";
    const entry = channels.get(key) ?? {
      label: channel ? getChannelLabel(channel) : "Unknown",
      counts: [0, 0, 0, 0, 0],
    };
    entry.counts[rating - 1]! += value;
    channels.set(key, entry);
    const days = daily.get(key) ?? new Map<string, [number, number]>();
    const cell = days.get(day) ?? [0, 0];
    days.set(day, [cell[0] + rating * value, cell[1] + value]);
    daily.set(key, days);
    if (channelFilter && key !== channelFilter) return null;
    counts.set(rating, (counts.get(rating) ?? 0) + value);
    total += value;
    sum += rating * value;
    return rating;
  };

  for (const row of conversationRows) {
    if (tally(row.channel, row.rating, row.day, row.value) !== null) {
      fromConversations += row.value;
    }
  }

  for (const row of ticketRows) {
    if (tally(row.channel, row.rating, row.day, row.value) !== null) {
      fromTickets += row.value;
    }
  }

  const byChannel: CsatChannelRow[] = [...channels.entries()]
    .map(([key, { label, counts: dist }]) => {
      const channelTotal = dist.reduce((a, n) => a + n, 0);
      const channelSum = dist.reduce((a, n, i) => a + n * (i + 1), 0);
      return {
        key,
        label,
        total: channelTotal,
        average: channelTotal > 0 ? channelSum / channelTotal : 0,
        satisfiedPct:
          channelTotal > 0
            ? Math.round(((dist[3]! + dist[4]!) / channelTotal) * 100)
            : 0,
        distribution: dist,
      };
    })
    .sort((a, b) => b.total - a.total || a.label.localeCompare(b.label));

  // Continuous day axis so a quiet day shows as a gap, not a skipped label.
  const trend: CsatTrendPoint[] = [];
  const allDays = [...daily.values()].flatMap((m) => [...m.keys()]).sort();
  if (allDays.length) {
    const last = Date.parse(`${allDays[allDays.length - 1]}T00:00:00Z`);
    const from = Math.max(
      Date.parse(`${allDays[0]}T00:00:00Z`),
      last - (CSAT_TREND_MAX_DAYS - 1) * DAY_MS,
    );
    for (let t = from; t <= last; t += DAY_MS) {
      const day = new Date(t).toISOString().slice(0, 10);
      const point: CsatTrendPoint = { day };
      for (const c of byChannel) {
        const cell = daily.get(c.key)?.get(day);
        point[c.key] = cell ? Number((cell[0] / cell[1]).toFixed(2)) : null;
      }
      trend.push(point);
    }
  }

  return {
    total,
    average: total > 0 ? sum / total : 0,
    distribution: [1, 2, 3, 4, 5].map((score) => ({
      score,
      count: counts.get(score) ?? 0,
    })),
    bySource: { conversations: fromConversations, tickets: fromTickets },
    byChannel,
    trend,
  };
}

/* ════════════════════════════════════════════════════════════════════════
   Conversations Statistics (satisfaction) report
   Real data only, team-scoped. The date window is applied in SQL; one
   per-conversation row is returned so the client can apply the channel
   filter without re-querying. A CSAT
   rating ≥4 counts as 👍 (satisfied), ≤2 as 👎. Response time is derived from
   the gap between the first inbound (visitor) message and the first subsequent
   outbound (agent/bot) reply; conversations where that gap cannot be derived
   contribute null (shown as "—") instead of a fabricated value.
   ════════════════════════════════════════════════════════════════════════ */

const INBOUND_SENDERS = new Set(["user", "visitor", "contact"]);

/** A satisfaction "thumb" derived from a 1–5 CSAT rating. */
export type CsatThumb = "up" | "down" | "neutral" | "none";

function ratingToThumb(rating: number): CsatThumb {
  if (rating >= 4) return "up";
  if (rating >= 1 && rating <= 2) return "down";
  if (rating === 3) return "neutral";
  return "none";
}

/** One conversation, with the real metrics the report filters/aggregates over. */
export type ConversationStat = {
  id: string;
  /** ISO date (YYYY-MM-DD) the conversation was created, for date bucketing. */
  createdAtISO: string;
  /** Normalized channel key (web, email, facebook, instagram, whatsapp, …). */
  channel: string;
  /** Human channel label. */
  channelLabel: string;
  /** Stable agent key: agent id, "ai" (AI holds it), or "unassigned". */
  agentKey: string;
  /** Agent display name, or "Unassigned" / "AI assistant". */
  agentName: string;
  /** CSAT rating 1–5, or 0 when not rated. */
  rating: number;
  thumb: CsatThumb;
  /** First-reply response time in seconds, or null when not derivable. */
  responseSeconds: number | null;
  /** Visitor messages in the conversation (internal notes excluded). */
  inboundMessages: number;
  /** Agent / AI replies in the conversation (internal notes excluded). */
  outboundMessages: number;
};

export type ConversationsStatisticsReport = {
  configured: boolean;
  conversations: ConversationStat[];
  /** Channel keys present in the data (for filter pills), e.g. ["web","email"]. */
  channels: { key: string; label: string }[];
};

const EMPTY_STATS_REPORT: ConversationsStatisticsReport = {
  configured: false,
  conversations: [],
  channels: [],
};

type CustodyFields = {
  assignedAgentId: string | null;
  aiEnabled: boolean;
  assignmentStatus: string | null;
};

/**
 * Unassigned = no agent owns it AND the AI does not hold it: it is waiting for
 * an agent ('queued'), went unclaimed ('timeout'), or has the AI switched off.
 * The same custody split as the inbox tabs (needsHumanFilter in
 * lib/conversations/queries.ts) — keep them in sync.
 */
function isWaitingForAgent(c: CustodyFields): boolean {
  if (c.assignedAgentId) return false;
  return (
    !c.aiEnabled ||
    c.assignmentStatus === "queued" ||
    c.assignmentStatus === "timeout"
  );
}

/** No agent owns it and the AI holds it (the inbox's AI Handled view). */
function isAiHandled(c: CustodyFields): boolean {
  return !c.assignedAgentId && !isWaitingForAgent(c);
}

/**
 * Build the Conversations Statistics report for a team from real data:
 * conversations, their messages (for response time), CSAT ratings from
 * conversations.csat_rating, and assigned-agent display names.
 */
export async function getConversationsStatisticsReport(
  teamId: string,
  /** Only conversations created inside the window. */
  range: ReportRange,
): Promise<ConversationsStatisticsReport> {
  if (!isDbConfigured()) {
    return EMPTY_STATS_REPORT;
  }

  const db = getDb();

  const convoRows = await db
    .select({
      id: conversations.id,
      createdAt: conversations.createdAt,
      channel: conversations.channel,
      assignedAgentId: conversations.assignedAgentId,
      aiEnabled: conversations.aiEnabled,
      assignmentStatus: conversations.assignmentStatus,
      csatRating: conversations.csatRating,
    })
    .from(conversations)
    .where(
      and(
        eq(conversations.teamId, teamId),
        inRange(conversations.createdAt, range),
      ),
    );

  if (convoRows.length === 0) {
    return { configured: true, conversations: [], channels: [] };
  }

  const conversationIds = convoRows.map((c) => c.id);

  // First-reply response time: pull message timestamps + sender types, ordered,
  // then in JS find first inbound → first later outbound per conversation.
  const messageRows = await db
    .select({
      conversationId: messages.conversationId,
      senderType: messages.senderType,
      isInternal: messages.isInternal,
      createdAt: messages.createdAt,
    })
    .from(messages)
    .where(inArray(messages.conversationId, conversationIds))
    .orderBy(asc(messages.createdAt));

  const responseByConversation = new Map<string, number>();
  const firstInbound = new Map<string, number>();
  const inboundCount = new Map<string, number>();
  const outboundCount = new Map<string, number>();
  for (const m of messageRows) {
    if (m.isInternal) continue;
    const isInbound = INBOUND_SENDERS.has(m.senderType.toLowerCase());
    const counter = isInbound ? inboundCount : outboundCount;
    counter.set(m.conversationId, (counter.get(m.conversationId) ?? 0) + 1);
    if (responseByConversation.has(m.conversationId)) continue;
    const ts = m.createdAt.getTime();
    if (isInbound) {
      if (!firstInbound.has(m.conversationId)) {
        firstInbound.set(m.conversationId, ts);
      }
      continue;
    }
    // Outbound (agent/bot): only counts once we've seen an inbound message.
    const inboundTs = firstInbound.get(m.conversationId);
    if (inboundTs !== undefined && ts >= inboundTs) {
      responseByConversation.set(
        m.conversationId,
        Math.round((ts - inboundTs) / 1000),
      );
    }
  }

  // Resolve assigned-agent display names in one query.
  const agentIds = Array.from(
    new Set(
      convoRows
        .map((c) => c.assignedAgentId)
        .filter((id): id is string => Boolean(id)),
    ),
  );
  const agentNameById = new Map<string, string>();
  if (agentIds.length > 0) {
    const agentRows = await db
      .select({
        id: userProfile.id,
        displayName: userProfile.displayName,
        emailId: userProfile.emailId,
      })
      .from(userProfile)
      .where(inArray(userProfile.id, agentIds));
    for (const a of agentRows) {
      agentNameById.set(
        a.id,
        resolveAgentDisplayName({
          displayName: a.displayName,
          emailId: a.emailId,
        }),
      );
    }
  }

  const channelKeys = new Set<string>();
  const stats: ConversationStat[] = convoRows.map((c) => {
    const channel = normalizeChannel(c.channel);
    channelKeys.add(channel);
    const rating = readCsatRating(c.csatRating);
    const aiHandled = isAiHandled(c);
    const agentName = c.assignedAgentId
      ? (agentNameById.get(c.assignedAgentId) ?? "Agent")
      : aiHandled
        ? "AI assistant"
        : "Unassigned";
    return {
      id: c.id,
      createdAtISO: c.createdAt.toISOString(),
      channel,
      channelLabel: getChannelLabel(channel),
      agentKey: c.assignedAgentId ?? (aiHandled ? "ai" : "unassigned"),
      agentName,
      rating,
      thumb: ratingToThumb(rating),
      responseSeconds: responseByConversation.get(c.id) ?? null,
      inboundMessages: inboundCount.get(c.id) ?? 0,
      outboundMessages: outboundCount.get(c.id) ?? 0,
    };
  });

  const channels = Array.from(channelKeys)
    .map((key) => ({ key, label: getChannelLabel(normalizeChannel(key)) }))
    .sort((a, b) => a.label.localeCompare(b.label));

  return { configured: true, conversations: stats, channels };
}

/* ════════════════════════════════════════════════════════════════════════
   Agent / Open-conversations report
   Real data only, team-scoped. Powers three Reports cards:

   1. Open Conversations
      - Open       : conversations.status === "open".
      - Unassigned : open conversations no agent owns and the AI does not hold
                     — waiting for an agent (queued), unclaimed (timeout), or
                     AI switched off. AI-held chats are not unassigned.
      - Pending    : conversations.status === "pending" (free-text status; this
                     deployment primarily uses "open"/"resolved", so Pending is
                     honestly 0 when no conversation carries that status).
      - Unattended : open conversations that have no outbound (agent/bot) reply
                     yet — derived from messages.senderType. A conversation is
                     "attended" once it has ≥1 non-internal outbound message
                     (sender is not user/visitor/contact). Open conversations
                     with zero such messages are "unattended" (awaiting a first
                     human/bot response).

   2. Agent status (from user_profile availability + derived load)
      - Online : agent_availability_status === 'AVAILABLE' AND not Busy.
      - Busy   : AVAILABLE AND open assigned conversations >= max capacity.
      - Offline: any other availability status.
        (Load is counted live from conversations — no stored counter.)

   3. Conversations by agents
      - For each agent in the org/team roster (user_team_assignments joined to
        user_profile), count their Open and Unattended conversations
        (conversations.assignedAgentId === agentId). Trailing "AI assistant"
        and "Unassigned" rows split the conversations with no assignee.
   ════════════════════════════════════════════════════════════════════════ */

const OUTBOUND_IS_INBOUND = INBOUND_SENDERS; // reuse: user/visitor/contact = inbound
const OPEN_CONVERSATION_STATUS = "open";
const PENDING_CONVERSATION_STATUS = "pending";

export type OpenConversationsCounts = {
  open: number;
  unattended: number;
  unassigned: number;
  pending: number;
};

export type AgentStatusCounts = {
  online: number;
  busy: number;
  offline: number;
};

export type ConversationsByAgentRow = {
  /** Stable key: agent id, or "unassigned". */
  agentKey: string;
  /** Agent display name, or "Unassigned". */
  name: string;
  /** Agent email, or null for the Unassigned row. */
  email: string | null;
  open: number;
  unattended: number;
};

export type ReportsAgentStats = {
  configured: boolean;
  openConversations: OpenConversationsCounts;
  agentStatus: AgentStatusCounts;
  byAgent: ConversationsByAgentRow[];
};

const EMPTY_AGENT_STATS: ReportsAgentStats = {
  configured: false,
  openConversations: { open: 0, unattended: 0, unassigned: 0, pending: 0 },
  agentStatus: { online: 0, busy: 0, offline: 0 },
  byAgent: [],
};

/**
 * Compute the agent-oriented Reports data for a team from real data only:
 * conversations (status + assignee), messages (to derive "unattended"),
 * the org member roster, and live-agent presence. Team-scoped.
 */
export async function getReportsAgentStats(
  teamId: string,
  /**
   * Window on `conversations.created_at` (inclusive start, exclusive end or
   * open-ended). Scopes the Open Conversations counts and the per-agent
   * breakdown; Agent status stays a live snapshot of the roster.
   */
  range: ReportRange,
): Promise<ReportsAgentStats> {
  if (!isDbConfigured()) {
    return EMPTY_AGENT_STATS;
  }

  const db = getDb();

  // Resolve the team's org so we can load the agent roster the same way the
  // Live Agents feature does (team members + org-level members).
  const teamRow = await db
    .select({ orgId: teams.orgId })
    .from(teams)
    .where(eq(teams.id, teamId))
    .limit(1);
  const orgId = teamRow[0]?.orgId ?? null;

  const convoRows = await db
    .select({
      id: conversations.id,
      status: conversations.status,
      assignedAgentId: conversations.assignedAgentId,
      aiEnabled: conversations.aiEnabled,
      assignmentStatus: conversations.assignmentStatus,
    })
    .from(conversations)
    .where(
      and(
        eq(conversations.teamId, teamId),
        inRange(conversations.createdAt, range),
      ),
    );

  // Determine which conversations are "attended" (have ≥1 outbound reply).
  const openConvoIds = convoRows
    .filter((c) => c.status.toLowerCase() === OPEN_CONVERSATION_STATUS)
    .map((c) => c.id);

  const attended = new Set<string>();
  if (openConvoIds.length > 0) {
    const msgRows = await db
      .select({
        conversationId: messages.conversationId,
        senderType: messages.senderType,
        isInternal: messages.isInternal,
      })
      .from(messages)
      .where(inArray(messages.conversationId, openConvoIds));
    for (const m of msgRows) {
      if (m.isInternal) continue;
      if (OUTBOUND_IS_INBOUND.has(m.senderType.toLowerCase())) continue;
      attended.add(m.conversationId);
    }
  }

  // Aggregate Open Conversations counts + per-agent tallies.
  const openConversations: OpenConversationsCounts = {
    open: 0,
    unattended: 0,
    unassigned: 0,
    pending: 0,
  };
  const perAgentOpen = new Map<string, number>();
  const perAgentUnattended = new Map<string, number>();
  let unassignedOpen = 0;
  let unassignedUnattended = 0;
  let aiOpen = 0;
  let aiUnattended = 0;

  for (const c of convoRows) {
    const status = c.status.toLowerCase();
    if (status === PENDING_CONVERSATION_STATUS) {
      openConversations.pending += 1;
    }
    if (status !== OPEN_CONVERSATION_STATUS) continue;

    openConversations.open += 1;
    const isUnattended = !attended.has(c.id);
    if (isUnattended) openConversations.unattended += 1;

    if (!c.assignedAgentId) {
      if (isWaitingForAgent(c)) {
        openConversations.unassigned += 1;
        unassignedOpen += 1;
        if (isUnattended) unassignedUnattended += 1;
      } else {
        aiOpen += 1;
        if (isUnattended) aiUnattended += 1;
      }
    } else {
      perAgentOpen.set(
        c.assignedAgentId,
        (perAgentOpen.get(c.assignedAgentId) ?? 0) + 1,
      );
      if (isUnattended) {
        perAgentUnattended.set(
          c.assignedAgentId,
          (perAgentUnattended.get(c.assignedAgentId) ?? 0) + 1,
        );
      }
    }
  }

  // Load the agent roster (same scope rules as Live Agents). Availability is
  // the declared preference on user_profile; load is derived from open
  // assigned conversations — no presence table.
  type RosterRow = {
    agentId: string;
    displayName: string | null;
    email: string;
    availabilityStatus: string | null;
    activeChats: number | null;
  };
  let rosterRows: RosterRow[] = [];
  if (orgId) {
    const activeChats = sql<number>`(
      SELECT COUNT(*)::int
      FROM conversations c
      WHERE c.team_id = ${teamId}
        AND c.assigned_agent_id = ${userProfile.id}
        AND c.status = 'open'
    )`.as("active_chats");

    // Team members via user_team_assignments (the single source of truth for
    // membership); ORG-level users are included since they can operate on
    // any team.
    rosterRows = await db
      .select({
        agentId: userProfile.id,
        displayName: userProfile.displayName,
        email: userProfile.emailId,
        availabilityStatus: userProfile.agentAvailabilityStatus,
        activeChats,
      })
      .from(userProfile)
      .leftJoin(
        userTeamAssignments,
        and(
          eq(userTeamAssignments.userId, userProfile.id),
          eq(userTeamAssignments.teamId, teamId),
        ),
      )
      .where(
        and(
          eq(userProfile.orgId, orgId),
          eq(userProfile.isActive, true),
          or(
            isNotNull(userTeamAssignments.userId),
            eq(userProfile.userLevel, "ORG"),
          ),
        ),
      )
      .orderBy(asc(userProfile.displayName), asc(userProfile.emailId));
  }

  // De-dupe roster (a member can match both the team and org-level union).
  const rosterByAgent = new Map<string, RosterRow>();
  for (const row of rosterRows) {
    if (!rosterByAgent.has(row.agentId)) {
      rosterByAgent.set(row.agentId, row);
    }
  }

  // Agent status counts from declared availability + derived load. There is no
  // capacity cap any more (agents claim chats rather than being filled to a
  // limit), so "busy" means holding at least one open chat, not "full".
  const agentStatus: AgentStatusCounts = { online: 0, busy: 0, offline: 0 };
  for (const row of rosterByAgent.values()) {
    const isOnline = row.availabilityStatus === "AVAILABLE";
    if (!isOnline) {
      agentStatus.offline += 1;
      continue;
    }
    if ((row.activeChats ?? 0) > 0) {
      agentStatus.busy += 1;
    } else {
      agentStatus.online += 1;
    }
  }

  // Conversations-by-agent table: every roster agent (so empty agents show 0),
  // plus any assigned agent not in the roster (e.g. removed member), plus a
  // trailing Unassigned row.
  const agentKeys = new Set<string>([
    ...rosterByAgent.keys(),
    ...perAgentOpen.keys(),
    ...perAgentUnattended.keys(),
  ]);

  const nameById = new Map<string, { name: string; email: string | null }>();
  for (const row of rosterByAgent.values()) {
    nameById.set(row.agentId, {
      name: resolveAgentDisplayName({
        displayName: row.displayName,
        emailId: row.email,
      }),
      email: row.email,
    });
  }
  // Resolve names for assigned agents missing from the roster.
  const missingIds = [...agentKeys].filter((id) => !nameById.has(id));
  if (missingIds.length > 0) {
    const extra = await db
      .select({
        id: userProfile.id,
        displayName: userProfile.displayName,
        emailId: userProfile.emailId,
      })
      .from(userProfile)
      .where(inArray(userProfile.id, missingIds));
    for (const a of extra) {
      nameById.set(a.id, {
        name: resolveAgentDisplayName({
          displayName: a.displayName,
          emailId: a.emailId,
        }),
        email: a.emailId,
      });
    }
  }

  const byAgent: ConversationsByAgentRow[] = [...agentKeys]
    .map((agentId) => {
      const meta = nameById.get(agentId);
      return {
        agentKey: agentId,
        name: meta?.name ?? "Agent",
        email: meta?.email ?? null,
        open: perAgentOpen.get(agentId) ?? 0,
        unattended: perAgentUnattended.get(agentId) ?? 0,
      };
    })
    .sort((a, b) => b.open - a.open || a.name.localeCompare(b.name));

  if (aiOpen > 0 || aiUnattended > 0) {
    byAgent.push({
      agentKey: "ai",
      name: "AI assistant",
      email: null,
      open: aiOpen,
      unattended: aiUnattended,
    });
  }

  if (unassignedOpen > 0 || unassignedUnattended > 0) {
    byAgent.push({
      agentKey: "unassigned",
      name: "Unassigned",
      email: null,
      open: unassignedOpen,
      unattended: unassignedUnattended,
    });
  }

  return {
    configured: true,
    openConversations,
    agentStatus,
    byAgent,
  };
}

/* ── Labels report ───────────────────────────────────────────────────────── */

export type LabelReportRow = {
  id: string;
  name: string;
  color: string;
  /** Conversations carrying this label. */
  total: number;
  open: number;
  resolved: number;
};

export type LabelsReport = {
  rows: LabelReportRow[];
  /** Conversations with no label applied. */
  unlabeled: number;
  totalConversations: number;
};

/**
 * Conversations grouped by applied label, counted in SQL from
 * `conversation_label_assignments` (indexed by team + label) — nothing is
 * loaded and bucketed in memory. A conversation with several labels counts
 * toward each of them; one whose only labels are deleted counts as unlabelled.
 */
export async function getLabelsReport(
  teamId: string,
  /** Counts only conversations started inside the window. */
  range?: ReportRange,
): Promise<LabelsReport> {
  if (!isDbConfigured()) {
    return { rows: [], unlabeled: 0, totalConversations: 0 };
  }

  const db = getDb();
  const inWindow = and(
    eq(conversations.teamId, teamId),
    inRange(conversations.createdAt, range),
  );
  const lowerStatus = sql`lower(coalesce(${conversations.status}, ''))`;

  const [labelRows, countRows, [totals]] = await Promise.all([
    db
      .select({
        id: conversationLabels.id,
        name: conversationLabels.name,
        color: conversationLabels.color,
      })
      .from(conversationLabels)
      .where(
        and(
          eq(conversationLabels.teamId, teamId),
          eq(conversationLabels.isDeleted, false),
        ),
      )
      .orderBy(asc(conversationLabels.name)),
    db
      .select({
        labelId: conversationLabelAssignments.labelId,
        total: sql<number>`count(*)::int`.as("total"),
        open: sql<number>`(count(*) filter (where ${lowerStatus} = 'open'))::int`.as(
          "open",
        ),
        resolved:
          sql<number>`(count(*) filter (where ${lowerStatus} = 'resolved'))::int`.as(
            "resolved",
          ),
      })
      .from(conversationLabelAssignments)
      .innerJoin(
        conversations,
        eq(conversations.id, conversationLabelAssignments.conversationId),
      )
      .where(
        and(
          eq(conversationLabelAssignments.teamId, teamId),
          isNull(conversationLabelAssignments.removedAt),
          inWindow,
        ),
      )
      .groupBy(conversationLabelAssignments.labelId),
    db
      .select({
        total: sql<number>`count(*)::int`.as("total"),
        // "conversations"."id" is written out, not interpolated: in a
        // single-table select Drizzle renders ${conversations.id} as a bare "id",
        // which is ambiguous inside this subquery (both joined tables have an id).
        unlabeled: sql<number>`(count(*) filter (where not exists (
          select 1
          from conversation_label_assignments a
          join conversation_labels l on l.id = a.label_id
          where a.conversation_id = "conversations"."id"
            and a.removed_at is null
            and l.is_deleted = false
        )))::int`.as("unlabeled"),
      })
      .from(conversations)
      .where(inWindow),
  ]);

  const counts = new Map(countRows.map((row) => [row.labelId, row]));

  const rows = labelRows
    .map((label) => {
      const count = counts.get(label.id);
      return {
        id: label.id,
        name: label.name,
        color: label.color,
        total: count?.total ?? 0,
        open: count?.open ?? 0,
        resolved: count?.resolved ?? 0,
      };
    })
    .sort((a, b) => b.total - a.total || a.name.localeCompare(b.name));

  return {
    rows,
    unlabeled: totals?.unlabeled ?? 0,
    totalConversations: totals?.total ?? 0,
  };
}

/* ── Message feedback report ─────────────────────────────────────────────── */

export type MessageFeedbackChannelRow = {
  /** Normalized channel key (web, email, whatsapp, …). */
  key: string;
  label: string;
  up: number;
  down: number;
  total: number;
};

export type MessageFeedbackReport = {
  /** Rated AI replies (👍 + 👎). */
  total: number;
  up: number;
  down: number;
  /** Share of rated replies marked helpful, 0–100. 0 when nothing is rated. */
  positivePct: number;
  /** Per-channel split, busiest first. */
  byChannel: MessageFeedbackChannelRow[];
  /** Most recent replies the customer marked unhelpful, newest first. */
  recentUnhelpful: {
    messageId: string;
    conversationId: string;
    channelLabel: string;
    /** Trimmed reply text, so the row stays readable in the table. */
    excerpt: string;
    createdAtISO: string;
  }[];
};

const EMPTY_MESSAGE_FEEDBACK: MessageFeedbackReport = {
  total: 0,
  up: 0,
  down: 0,
  positivePct: 0,
  byChannel: [],
  recentUnhelpful: [],
};

/** How many unhelpful replies the report lists. */
const RECENT_UNHELPFUL_LIMIT = 10;

function excerptOf(content: string): string {
  const flat = content.replace(/\s+/g, " ").trim();
  return flat.length > 180 ? `${flat.slice(0, 180)}…` : flat;
}

/**
 * Per-message feedback on the AI's replies: the 👍 / 👎 customers tap under a
 * bot answer in the widget (`messages.rating` = 1 / -1, written by the widget
 * worker). Team-scoped, real data only — messages with a NULL rating are never
 * counted, so an account that has the widget's feedback buttons switched off
 * simply reports zero rather than a fabricated score.
 *
 * The totals are grouped in Postgres (at most two rows per channel) off the
 * partial rated-messages index; only the short unhelpful list streams rows.
 */
export async function getMessageFeedbackReport(
  teamId: string,
  /** Counts only replies sent inside the window. */
  range?: ReportRange,
): Promise<MessageFeedbackReport> {
  if (!isDbConfigured()) {
    return EMPTY_MESSAGE_FEEDBACK;
  }

  const db = getDb();
  const [grouped, unhelpfulRows] = await Promise.all([
    db
      .select({
        channel: conversations.channel,
        rating: messages.rating,
        value: count(),
      })
      .from(messages)
      .innerJoin(conversations, eq(messages.conversationId, conversations.id))
      .where(
        and(
          eq(conversations.teamId, teamId),
          inArray(messages.rating, [1, -1]),
          inRange(messages.createdAt, range),
        ),
      )
      .groupBy(conversations.channel, messages.rating),
    db
      .select({
        messageId: messages.id,
        conversationId: messages.conversationId,
        channel: conversations.channel,
        content: messages.content,
        createdAt: messages.createdAt,
      })
      .from(messages)
      .innerJoin(conversations, eq(messages.conversationId, conversations.id))
      .where(
        and(
          eq(conversations.teamId, teamId),
          eq(messages.rating, -1),
          inRange(messages.createdAt, range),
        ),
      )
      .orderBy(desc(messages.createdAt))
      .limit(RECENT_UNHELPFUL_LIMIT),
  ]);

  const byChannel = new Map<string, MessageFeedbackChannelRow>();
  let up = 0;
  let down = 0;

  for (const row of grouped) {
    const key = normalizeChannel(row.channel);
    const bucket = byChannel.get(key) ?? {
      key,
      label: getChannelLabel(key),
      up: 0,
      down: 0,
      total: 0,
    };
    if (row.rating === 1) {
      bucket.up += row.value;
      up += row.value;
    } else {
      bucket.down += row.value;
      down += row.value;
    }
    bucket.total = bucket.up + bucket.down;
    byChannel.set(key, bucket);
  }

  const total = up + down;

  return {
    total,
    up,
    down,
    positivePct: total > 0 ? Math.round((up / total) * 100) : 0,
    byChannel: [...byChannel.values()].sort(
      (a, b) => b.total - a.total || a.label.localeCompare(b.label),
    ),
    recentUnhelpful: unhelpfulRows.map((row) => ({
      messageId: row.messageId,
      conversationId: row.conversationId,
      channelLabel: getChannelLabel(normalizeChannel(row.channel)),
      excerpt: excerptOf(row.content ?? ""),
      createdAtISO: (row.createdAt ?? new Date()).toISOString(),
    })),
  };
}
