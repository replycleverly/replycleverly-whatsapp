import "server-only";

import {
  and,
  asc,
  count,
  desc,
  eq,
  inArray,
  isNull,
  notInArray,
  or,
  sql,
} from "drizzle-orm";

import { getDb, isDbConfigured } from "@/lib/db";
import {
  contacts,
  conversationLabels,
  conversationMetadata,
  conversations,
  messageAttachments,
  messages,
  teams,
  userProfile,
} from "@/lib/db/schema";
import { isAiChannelEnabled } from "@/lib/ai-agent/channel-ai";
import { validateRequestedTeamId } from "@/lib/team/validation";

import type { ConversationAppliedLabel, ConversationChannel } from "./types";

import {
  getConversationMessageFromDO,
  type DoConversationMessage,
} from "./do-messages";

import {
  getDisplayName,
  getInitials,
  mapConversationsToListItems,
  mapMessageRow,
  type MessageSenderProfile,
} from "./format";
import { getStatusEventsByConversation } from "./status-events";
import { isNotSocialSurface, isSocialSurface } from "./social-surface";
import type {
  ConversationMessageData,
  ConversationMessageError,
  ConversationStatusFilter,
  ConversationTab,
  ConversationsPageData,
  ConversationsPageError,
} from "./types";

// The live statuses. The chat worker resolves AI-only chats after its 15-minute
// idle alarm, so on the browsing views (AI Handled, All Messages) most rows are
// already resolved — those views default to 'any'; the work queues (My
// Messages, Unassigned) default to these live statuses.
const ACTIVE_STATUSES = ["open", "snoozed"];

/**
 * The statuses each filter option loads. 'any' is every conversation; 'all'
 * means "still live" (the UI names it "Open & Snoozed") — see
 * CONVERSATION_STATUS_FILTERS and defaultStatusFilterForTab in
 * components/dashboard/conversations/all-conversations-page-content.tsx.
 */
const STATUSES_BY_FILTER: Record<ConversationStatusFilter, string[]> = {
  any: ["open", "snoozed", "resolved"],
  all: ACTIVE_STATUSES,
  open: ["open"],
  snoozed: ["snoozed"],
  resolved: ["resolved"],
};
// Rows per status filter. There is no pagination, so this is the whole list:
// beyond it the tab badge (counted unbounded in getTabCounts) reads higher than
// the number of rows actually rendered.
const CONVERSATIONS_LIMIT = 50;
const MESSAGES_PER_CONVERSATION_LIMIT = 100;

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Channels whose live messages are held in the chat worker's ChatRoom Durable
 * Object and only flushed to Postgres on the idle-timeout alarm. For these we
 * read both stores; every other channel writes to Postgres directly.
 *
 * Provider channels are DO-backed too: their webhooks land in the chat worker
 * (/channels/<provider>) and flow through the same ChatRoom Durable Object.
 */
const DO_BACKED_CHANNELS = new Set([
  "web",
  "website",
  "whatsapp",
  "instagram",
  "facebook",
  "messenger",
  "threads",
  "youtube",
  "tiktok",
  "sms",
  "voice",
  "telegram",
  "line",
  "twitter",
  "email",
]);

/**
 * Custody of a conversation nobody is assigned to: the AI holds it while its
 * per-conversation toggle is on (conversations.ai_enabled) AND it is not in the
 * human-handoff pipeline — 'queued' is waiting for an agent to claim it and
 * 'timeout' went unclaimed and fell back to a ticket, so neither is AI-owned.
 *
 * The two unassigned views are exact complements of this predicate, so every
 * conversation in the inbox lands in exactly one of Mine / AI Handled /
 * Unassigned:
 *   AI Handled  = no agent AND aiCustody
 *   Unassigned  = no agent AND NOT aiCustody  (i.e. a human needs to take it)
 */
const aiHandledFilter = and(
  isNull(conversations.assignedAgentId),
  eq(conversations.aiEnabled, true),
  notInArray(conversations.assignmentStatus, ["queued", "timeout"]),
);

// De Morgan of the custody predicate above (ai_enabled is NOT NULL, so
// `NOT ai_enabled` is exactly `ai_enabled = false` — no three-valued gap).
const needsHumanFilter = and(
  isNull(conversations.assignedAgentId),
  or(
    eq(conversations.aiEnabled, false),
    inArray(conversations.assignmentStatus, ["queued", "timeout"]),
  ),
);

function buildConversationFilter(
  teamId: string,
  tab: ConversationTab,
  agentId: string,
  statuses: string[],
) {
  const base = and(
    eq(conversations.teamId, teamId),
    inArray(conversations.status, statuses),
  );

  // Comments are their own view and never appear as chats.
  if (tab === "social") {
    return and(base, isSocialSurface);
  }

  if (tab === "mine") {
    return and(base, isNotSocialSurface, eq(conversations.assignedAgentId, agentId));
  }

  if (tab === "unassigned") {
    return and(base, isNotSocialSurface, needsHumanFilter);
  }

  if (tab === "ai") {
    return and(base, isNotSocialSurface, aiHandledFilter);
  }

  return and(base, isNotSocialSurface);
}

// Counted over the SAME statuses the list is showing, so the tab badges never
// promise rows the current filter excludes.
async function getTabCounts(teamId: string, agentId: string, statuses: string[]) {
  const db = getDb();
  const openFilter = and(
    eq(conversations.teamId, teamId),
    inArray(conversations.status, statuses),
  );

  // Chat views exclude Comments, which have their own count.
  const chatFilter = and(openFilter, isNotSocialSurface);

  const [mineRow, unassignedRow, aiRow, allRow, socialRow] = await Promise.all([
    db
      .select({ value: count() })
      .from(conversations)
      .where(and(chatFilter, eq(conversations.assignedAgentId, agentId))),
    db
      .select({ value: count() })
      .from(conversations)
      .where(and(chatFilter, needsHumanFilter)),
    db
      .select({ value: count() })
      .from(conversations)
      .where(and(chatFilter, aiHandledFilter)),
    db.select({ value: count() }).from(conversations).where(chatFilter),
    db
      .select({ value: count() })
      .from(conversations)
      .where(and(openFilter, isSocialSurface)),
  ]);

  return {
    mine: mineRow[0]?.value ?? 0,
    unassigned: unassignedRow[0]?.value ?? 0,
    ai: aiRow[0]?.value ?? 0,
    all: allRow[0]?.value ?? 0,
    social: socialRow[0]?.value ?? 0,
  };
}

function groupMessagesByConversation(
  rows: (typeof messages.$inferSelect)[],
): Map<string, (typeof messages.$inferSelect)[]> {
  const grouped = new Map<string, (typeof messages.$inferSelect)[]>();

  for (const row of rows) {
    const existing = grouped.get(row.conversationId) ?? [];
    existing.push(row);
    grouped.set(row.conversationId, existing);
  }

  for (const [conversationId, conversationMessages] of grouped) {
    grouped.set(
      conversationId,
      conversationMessages.slice(-MESSAGES_PER_CONVERSATION_LIMIT),
    );
  }

  return grouped;
}

function groupAttachmentsByMessage(
  rows: (typeof messageAttachments.$inferSelect)[],
): Map<string, (typeof messageAttachments.$inferSelect)[]> {
  const grouped = new Map<string, (typeof messageAttachments.$inferSelect)[]>();

  for (const row of rows) {
    const existing = grouped.get(row.messageId) ?? [];
    existing.push(row);
    grouped.set(row.messageId, existing);
  }

  return grouped;
}

async function getSenderProfilesById(
  senderIds: string[],
): Promise<Map<string, MessageSenderProfile>> {
  if (senderIds.length === 0) {
    return new Map();
  }

  const db = getDb();
  const rows = await db
    .select({
      id: userProfile.id,
      displayName: userProfile.displayName,
      emailId: userProfile.emailId,
    })
    .from(userProfile)
    .where(inArray(userProfile.id, senderIds));

  return new Map(
    rows.map((row) => [
      row.id,
      { displayName: row.displayName, emailId: row.emailId },
    ]),
  );
}

async function getTeamLabels(
  teamId: string,
): Promise<ConversationAppliedLabel[]> {
  const db = getDb();
  const rows = await db
    .select({
      id: conversationLabels.id,
      name: conversationLabels.name,
      color: conversationLabels.color,
    })
    .from(conversationLabels)
    // Match Settings → Labels (lib/labels/queries.ts → getTeamLabels): scope by
    // team and exclude only deleted labels. We intentionally do NOT filter on
    // isActive here so that every label visible in Settings is also selectable
    // in All Conversations, and so applied labels (looked up by id below) still
    // resolve to a chip even if the label was later toggled inactive.
    .where(
      and(
        eq(conversationLabels.teamId, teamId),
        eq(conversationLabels.isDeleted, false),
      ),
    )
    .orderBy(asc(conversationLabels.name));

  return rows;
}

function collectSenderIds(
  rows: (typeof messages.$inferSelect)[],
): string[] {
  return [
    ...new Set(
      rows
        .map((row) => row.senderId)
        .filter((id): id is string => id != null),
    ),
  ];
}

/**
 * @param focusConversationId - A conversation a link asked to open
 *   (`?conversation=<id>` from a ticket or booking). When it belongs to this
 *   business but falls outside the page — another tab, or past the
 *   CONVERSATIONS_LIMIT window — it is fetched on its own and put at the top,
 *   so the link always lands on it. Scoped to the validated team like every
 *   other row here, so an id from another business is simply not found.
 */
/**
 * Per channel badge, whether the team's Deployment step lets the AI answer
 * there. The widget's badge is "web" but its conversations carry the raw
 * channel key "website", which is what the chat worker gates on.
 */
function buildAiChannelEnabled(
  runtimeConfig: unknown,
): Partial<Record<ConversationChannel, boolean>> {
  const badges: ConversationChannel[] = [
    "whatsapp",
    "instagram",
    "facebook",
    "messenger",
    "threads",
    "email",
    "sms",
    "telegram",
    "web",
  ];
  return Object.fromEntries(
    badges.map((badge) => [
      badge,
      isAiChannelEnabled(runtimeConfig, badge === "web" ? "website" : badge),
    ]),
  );
}

export async function getConversationsPageData(
  teamId: string,
  tab: ConversationTab = "mine",
  statusFilter: ConversationStatusFilter = "all",
  focusConversationId: string | null = null,
): Promise<ConversationsPageData | ConversationsPageError> {
  if (!isDbConfigured()) {
    return { message: "Database is not configured." };
  }

  const teamScope = await validateRequestedTeamId(teamId);
  if (!teamScope.ok) {
    return { message: teamScope.error, denied: true };
  }

  const db = getDb();
  const statuses = STATUSES_BY_FILTER[statusFilter] ?? ACTIVE_STATUSES;
  const filter = buildConversationFilter(
    teamScope.teamId,
    tab,
    teamScope.profileUserId,
    statuses,
  );

  // The Unassigned tab is a work queue: the customer who has been waiting the
  // longest should be answered first, so order it oldest-wait-first. Some queued
  // rows have escalated_at NULL (the no-escalation-metadata handoff branch), so
  // fall back to updated_at, then created_at. Every other tab stays newest-first.
  const orderBy =
    tab === "unassigned"
      ? asc(
          sql`COALESCE(${conversations.escalatedAt}, ${conversations.updatedAt}, ${conversations.createdAt})`,
        )
      : desc(conversations.createdAt);

  const [pageRows, tabCounts, teamRow, teamLabels] = await Promise.all([
    db
      .select()
      .from(conversations)
      .where(filter)
      .orderBy(orderBy)
      .limit(CONVERSATIONS_LIMIT),
    getTabCounts(teamScope.teamId, teamScope.profileUserId, statuses),
    db
      .select({ name: teams.name, agentRuntimeConfig: teams.agentRuntimeConfig })
      .from(teams)
      .where(eq(teams.id, teamScope.teamId))
      .limit(1),
    getTeamLabels(teamScope.teamId),
  ]);

  const aiChannelEnabled = buildAiChannelEnabled(teamRow[0]?.agentRuntimeConfig);

  let conversationRows = pageRows;
  let focusNotFound: boolean | undefined;
  if (focusConversationId) {
    if (!pageRows.some((row) => row.id === focusConversationId)) {
      const focusRows = UUID_RE.test(focusConversationId)
        ? await db
            .select()
            .from(conversations)
            .where(
              and(
                eq(conversations.teamId, teamScope.teamId),
                eq(conversations.id, focusConversationId),
              ),
            )
            .limit(1)
        : [];
      if (focusRows.length > 0) {
        conversationRows = [...focusRows, ...pageRows];
      } else {
        focusNotFound = true;
      }
    }
  }

  const labelsById = new Map(teamLabels.map((label) => [label.id, label]));
  const conversationIds = conversationRows.map((row) => row.id);

  if (conversationIds.length === 0) {
    return {
      conversations: [],
      tabCounts,
      teamId: teamScope.teamId,
      availableLabels: teamLabels,
      aiChannelEnabled,
      focusNotFound,
    };
  }

  const messageRows = await db
    .select()
    .from(messages)
    .where(
      and(
        inArray(messages.conversationId, conversationIds),
        eq(messages.isInternal, false),
      ),
    )
    .orderBy(asc(messages.createdAt));

  const contactIds = [
    ...new Set(
      conversationRows
        .map((row) => row.contactId)
        .filter((id): id is string => id != null),
    ),
  ];

  const messageIds = messageRows.map((row) => row.id);
  const [
    attachmentRows,
    sendersById,
    contactRows,
    deviceRows,
    statusEventsByConversationId,
  ] = await Promise.all([
      messageIds.length > 0
        ? db
            .select()
            .from(messageAttachments)
            .where(inArray(messageAttachments.messageId, messageIds))
            .orderBy(asc(messageAttachments.createdAt))
        : Promise.resolve([]),
      getSenderProfilesById(collectSenderIds(messageRows)),
      contactIds.length > 0
        ? db
            .select({
              id: contacts.id,
              name: contacts.name,
              email: contacts.email,
              phone: contacts.phone,
              identityVerified: contacts.identityVerified,
            })
            .from(contacts)
            .where(inArray(contacts.id, contactIds))
        : Promise.resolve([]),
      // Visitor device context (conversation_metadata), written once with the
      // conversation by the widget worker. Rows created before device capture
      // shipped carry nulls throughout, which the panel renders as "no device
      // recorded" rather than a fabricated guess.
      db
        .select({
          conversationId: conversationMetadata.conversationId,
          userAgent: conversationMetadata.userAgent,
          browser: conversationMetadata.browser,
          os: conversationMetadata.os,
          deviceType: conversationMetadata.deviceType,
          country: conversationMetadata.country,
        })
        .from(conversationMetadata)
        .where(inArray(conversationMetadata.conversationId, conversationIds)),
      // Closes/reopens for the same window of conversations — the thread's
      // inline "Resolved on …" markers.
      getStatusEventsByConversation(conversationIds),
    ]);

  const contactsById = new Map(
    contactRows.map((row) => [
      row.id,
      {
        name: row.name,
        email: row.email,
        phone: row.phone,
        identityVerified: row.identityVerified,
      },
    ]),
  );

  const devicesByConversationId = new Map(
    deviceRows.map((row) => [
      row.conversationId,
      {
        userAgent: row.userAgent,
        browser: row.browser,
        os: row.os,
        deviceType: row.deviceType,
        country: row.country,
      },
    ]),
  );

  const listItems = mapConversationsToListItems({
    conversations: conversationRows,
    messagesByConversationId: groupMessagesByConversation(messageRows),
    attachmentsByMessageId: groupAttachmentsByMessage(attachmentRows),
    sendersById,
    teamName: teamRow[0]?.name ?? null,
    labelsById,
    contactsById,
    devicesByConversationId,
    statusEventsByConversationId,
  });

  return {
    conversations: listItems,
    tabCounts,
    teamId: teamScope.teamId,
    availableLabels: teamLabels,
    aiChannelEnabled,
    focusNotFound,
  };
}

/**
 * Stamp the team-inbox read cursor: called when an agent opens a conversation.
 * Unread is derived as "customer message newer than last_read_at", so setting
 * the cursor to now() clears the marker for the whole team.
 */
export async function markConversationRead(
  teamId: string,
  conversationId: string,
): Promise<{ ok: boolean }> {
  if (!isDbConfigured()) return { ok: false };

  const teamScope = await validateRequestedTeamId(teamId);
  if (!teamScope.ok) return { ok: false };

  const db = getDb();
  await db
    .update(conversations)
    .set({ lastReadAt: new Date() })
    .where(
      and(
        eq(conversations.id, conversationId),
        eq(conversations.teamId, teamScope.teamId),
      ),
    );

  return { ok: true };
}

export async function getConversationMessage(
  teamId: string,
  conversationId: string,
  messageId: string,
  agentId: string
): Promise<ConversationMessageData | ConversationMessageError> {
  if (!isDbConfigured()) {
    return { message: "Database is not configured." };
  }

  const teamScope = await validateRequestedTeamId(teamId);
  if (!teamScope.ok) {
    return { message: teamScope.error, denied: true };
  }

  const db = getDb();

  // Scope the single-message load the same way the list query scopes the "all"
  // tab (getConversationsPageData → buildConversationFilter): by teamId only,
  // with no assignedAgentId requirement. validateRequestedTeamId above already
  // enforces that the caller belongs to this team, so team isolation is intact.
  // Requiring assignedAgentId === agentId here previously caused sent/incoming
  // messages to vanish (until a full reload) in the All/Unassigned views, where
  // the conversation is not assigned to the current agent.
  void agentId;
  const [conversationRow] = await db
    .select()
    .from(conversations)
    .where(
      and(
        eq(conversations.id, conversationId),
        eq(conversations.teamId, teamScope.teamId),
      ),
    )
    .limit(1);

  if (!conversationRow) {
    return { message: "Conversation not found." };
  }

  // Check the channel source first: widget ("web") conversations keep live
  // messages in the ChatRoom Durable Object until the idle flush, so we read
  // Supabase and the DO together and use whichever store has the message.
  // Provider channels (WhatsApp, Instagram, …) write to Postgres directly.
  const isDoBacked = DO_BACKED_CHANNELS.has(
    conversationRow.channel.toLowerCase(),
  );

  const [[messageRow], doMessage] = await Promise.all([
    db
      .select()
      .from(messages)
      .where(
        and(
          eq(messages.id, messageId),
          eq(messages.conversationId, conversationId),
          eq(messages.isInternal, false),
        ),
      )
      .limit(1),
    isDoBacked
      ? getConversationMessageFromDO(teamScope.teamId, conversationId, messageId)
      : Promise.resolve(null),
  ]);

  if (!messageRow && !doMessage) {
    return { message: "Message not found." };
  }

  const displayName = getDisplayName(conversationRow);
  const initials = getInitials(displayName);

  // Prefer the Supabase row (it carries AI/token fields and durable
  // attachments); fall back to the DO record for not-yet-flushed messages.
  if (messageRow) {
    const [attachmentRows, sendersById] = await Promise.all([
      db
        .select()
        .from(messageAttachments)
        .where(eq(messageAttachments.messageId, messageId))
        .orderBy(asc(messageAttachments.createdAt)),
      getSenderProfilesById(messageRow.senderId ? [messageRow.senderId] : []),
    ]);

    return {
      message: mapMessageRow(
        messageRow,
        attachmentRows,
        initials,
        messageRow.senderId ? sendersById.get(messageRow.senderId) : undefined,
      ),
      activityAt: messageRow.createdAt.toISOString(),
    };
  }

  const doRow = toMessageRowFromDo(doMessage!);
  const sendersById = await getSenderProfilesById(
    doRow.senderId ? [doRow.senderId] : [],
  );

  return {
    message: mapMessageRow(
      doRow,
      toAttachmentRowsFromDo(doMessage!),
      initials,
      doRow.senderId ? sendersById.get(doRow.senderId) : undefined,
    ),
    activityAt: doRow.createdAt.toISOString(),
  };
}

/** Shape a DO-held message like a Postgres row so mapMessageRow can render it. */
function toMessageRowFromDo(
  doMessage: DoConversationMessage,
): typeof messages.$inferSelect {
  return {
    id: doMessage.id,
    conversationId: doMessage.conversationId,
    senderId: doMessage.senderId,
    replyToId: null,
    senderType: doMessage.senderType,
    content: doMessage.content,
    isInternal: false,
    isFromNativeApp: doMessage.isFromNativeApp,
    // A Durable-Object-held message has not reached Postgres yet, so it carries
    // no booking columns. Null rather than omitted: this function's contract is
    // to look exactly like a row, and a missing key would read as `undefined`
    // in the renderer rather than "not a booking message".
    bookingKind: null,
    appointmentId: null,
    inputToken: 0,
    outputToken: 0,
    thinkingToken: 0,
    aiFamily: null,
    aiModel: null,
    // The DO copy carries no rating — feedback is written straight to Postgres,
    // and this row is only used until the write-through lands.
    rating: null,
    metadata: doMessage.metadata,
    createdAt: doMessage.createdAt,
  };
}

function toAttachmentRowsFromDo(
  doMessage: DoConversationMessage,
): (typeof messageAttachments.$inferSelect)[] {
  return doMessage.attachments.map((attachment) => ({
    id: attachment.id,
    messageId: doMessage.id,
    filePath: attachment.filePath,
    fileName: attachment.fileName,
    mimeType: attachment.mimeType,
    fileSize: attachment.fileSize,
    metadata: {},
    createdAt: doMessage.createdAt,
  }));
}
