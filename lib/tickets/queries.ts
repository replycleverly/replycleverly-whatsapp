import "server-only";

import { and, asc, desc, eq, gte, ilike, inArray, or, sql } from "drizzle-orm";

import { getDb, isDbConfigured } from "@/lib/db";
import {
  tickets,
  ticketComments,
  ticketTimelineEvents,
  contacts,
  conversations,
  messages,
  messageAttachments,
  teams,
  userProfile,
  type TicketRow,
  type TicketCommentRow,
  type ContactRow,
} from "@/lib/db/schema";
import { computeTicketSla, type TicketSla } from "@/lib/customer-service/sla";

export type TicketListStatusFilter = "all" | "open" | "pending" | "closed";
export type TicketListPriorityFilter =
  | "all"
  | "LOW"
  | "MEDIUM"
  | "HIGH"
  | "URGENT";
export type TicketListDateFilter = "all" | "today" | "7" | "30";

export type TicketsPageParams = {
  status?: TicketListStatusFilter;
  priority?: TicketListPriorityFilter;
  dateFilter?: TicketListDateFilter;
  /** Matched against reference, subject, description, contact name/email. */
  search?: string;
  /** 1-indexed. */
  page?: number;
  pageSize?: number;
};

export type TicketsPageResult = {
  items: TicketListItem[];
  totalCount: number;
  page: number;
  pageSize: number;
};

const DEFAULT_TICKETS_PAGE_SIZE = 25;
const MAX_TICKETS_PAGE_SIZE = 100;

function startOfDay(date: Date): Date {
  const d = new Date(date);
  d.setHours(0, 0, 0, 0);
  return d;
}

/** A ticket joined with the minimal contact fields needed by the list view. */
export type TicketListItem = {
  ticket: TicketRow;
  contactName: string | null;
  contactEmail: string | null;
  /** True when the ticket's linked conversation has customer attachments. */
  hasAttachments: boolean;
};

/** Aggregate stats for the tickets list strip. Computed from real rows only. */
export type TicketStats = {
  total: number;
  open: number;
  pending: number;
  closedToday: number;
  /** Average resolution time in hours across resolved/closed tickets, or null. */
  avgResolutionHours: number | null;
};

/** An attachment surfaced from the ticket's linked conversation messages. */
export type TicketAttachment = {
  id: string;
  fileName: string;
  filePath: string;
  mimeType: string;
  fileSize: number;
  isImage: boolean;
};

/**
 * An image attachment uploaded directly on a manually-created ticket and stored
 * in `ticket.metadata.attachments`. These have no linked conversation message,
 * so they carry their own public R2 URL.
 */
export type TicketMetadataAttachment = {
  name: string;
  url: string;
  mime: string;
};

/** A label/value row collected by the AI, stored in ticket metadata. */
export type TicketCollectedField = {
  label: string;
  value: string;
};

export type TicketClosingInfo = {
  closingReason: string | null;
  noteToCustomer: string | null;
  internalNote: string | null;
  emailSubject: string | null;
  emailBody: string | null;
  emailSent: boolean;
};

/** A single event on the ticket timeline. `dot` maps to a tk-tl-dot color. */
export type TicketTimelineEvent = {
  dot: "c" | "s" | "cl" | "n";
  event: string;
  time: string;
};

/** Event kinds recorded to `ticket_timeline_events`. */
/**
 * Event types written by the ticket DB triggers (see
 * drizzle/ticket_db_offload_migration.sql). Unknown types render with the
 * neutral dot, so new trigger events degrade gracefully here.
 */
export type TicketTimelineEventType =
  | "created"
  | "status_changed"
  | "priority_changed"
  | "assigned"
  | "comment_added"
  | "closed"
  | "reopened"
  | "deleted";

const TIMELINE_EVENT_DOT: Record<TicketTimelineEventType, TicketTimelineEvent["dot"]> = {
  created: "c",
  status_changed: "s",
  priority_changed: "s",
  assigned: "n",
  comment_added: "n",
  closed: "cl",
  reopened: "s",
  deleted: "cl",
};

/**
 * Who the ticket is for, resolved for display and for customer emails. AI and
 * worker-created tickets usually carry no `contact_id` of their own, so this
 * falls back to the linked conversation's contact, then to details stored on
 * the ticket (`metadata.customer`, `metadata.guestEmail`) and the
 * conversation's guest email.
 */
export type TicketCustomer = {
  name: string | null;
  email: string | null;
  phone: string | null;
};

export type TicketDetail = {
  ticket: TicketRow;
  contact: ContactRow | null;
  customer: TicketCustomer;
  comments: TicketCommentRow[];
  channel: string | null;
  attachments: TicketAttachment[];
  /** Image attachments stored on the ticket itself (manual creation). */
  metadataAttachments: TicketMetadataAttachment[];
  collectedFields: TicketCollectedField[];
  /** Human-readable AI trigger that created the ticket, or null when N/A. */
  aiTrigger: string | null;
  /** Whether the ticket was created by the AI (escalation / trigger source). */
  createdByAi: boolean;
  /** Display name of the assigned agent, if any. */
  assignedAgentName: string | null;
  /** Chronological timeline built from real ticket fields. */
  timeline: TicketTimelineEvent[];
  closing: TicketClosingInfo;
  /** First-response & resolution SLA status (from the ticket's SLA columns). */
  sla: TicketSla;
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function readString(value: unknown): string | null {
  return typeof value === "string" && value.trim().length > 0
    ? value
    : null;
}

/** Customer details stored on the ticket itself, when no contact row exists. */
function readMetadataCustomer(metadata: unknown): TicketCustomer {
  if (!isRecord(metadata)) return { name: null, email: null, phone: null };
  const customer = isRecord(metadata.customer) ? metadata.customer : {};
  return {
    name: readString(customer.name),
    email: readString(customer.email) ?? readString(metadata.guestEmail),
    phone: readString(customer.phone),
  };
}

/**
 * Read the AI-collected "Additional Details" from ticket metadata.
 * Accepts either an array of {label,value} pairs or a flat object map.
 * Returns an empty list when nothing was stored (caller hides the section).
 */
export function readCollectedFields(metadata: unknown): TicketCollectedField[] {
  if (!isRecord(metadata)) return [];
  const raw = metadata.collectedFields;
  const out: TicketCollectedField[] = [];

  if (Array.isArray(raw)) {
    for (const entry of raw) {
      if (!isRecord(entry)) continue;
      const label = readString(entry.label);
      const value =
        readString(entry.value) ??
        (entry.value === null || entry.value === undefined
          ? null
          : String(entry.value));
      if (label && value !== null && value.length > 0) {
        out.push({ label, value });
      }
    }
    return out;
  }

  if (isRecord(raw)) {
    for (const [label, value] of Object.entries(raw)) {
      const str =
        readString(value) ??
        (value === null || value === undefined ? null : String(value));
      if (label.trim().length > 0 && str !== null && str.length > 0) {
        out.push({ label, value: str });
      }
    }
  }

  return out;
}

/**
 * Build the AI-trigger chip text from ticket metadata. Supports either a stored
 * string (`metadata.aiTrigger`) or an array of trigger keywords
 * (`metadata.triggerWords` / `metadata.aiTriggerWords`), rendered as
 * "Keywords: refund, unacceptable". Returns null when nothing is stored so the
 * caller hides the section.
 */
export function readAiTrigger(metadata: unknown): string | null {
  if (!isRecord(metadata)) return null;

  const direct = readString(metadata.aiTrigger);
  if (direct) return direct;

  const rawWords =
    (Array.isArray(metadata.triggerWords) && metadata.triggerWords) ||
    (Array.isArray(metadata.aiTriggerWords) && metadata.aiTriggerWords) ||
    null;
  if (rawWords) {
    const words = rawWords
      .map((w) => readString(w))
      .filter((w): w is string => w !== null);
    if (words.length > 0) {
      return `Keywords: ${words.join(", ")}`;
    }
  }

  const reason = readString(metadata.aiTriggerReason);
  if (reason) return reason;

  return null;
}

const AI_SOURCES = new Set([
  "escalation",
  "escalation_timeout",
  "ai",
  "trigger",
  "trigger_word",
  "sentiment",
  "auto",
]);

function isAiSource(source: string | null): boolean {
  if (!source) return false;
  const s = source.toLowerCase();
  if (AI_SOURCES.has(s)) return true;
  return s.includes("escalat") || s.includes("trigger") || s.startsWith("ai");
}

function formatTimelineTime(value: Date | string): string {
  const date = value instanceof Date ? value : new Date(value);
  const month = new Intl.DateTimeFormat("en-US", { month: "short" }).format(
    date,
  );
  const day = date.getDate();
  const time = new Intl.DateTimeFormat("en-US", {
    hour: "numeric",
    minute: "2-digit",
    hour12: true,
  }).format(date);
  return `${month} ${day} · ${time}`;
}

/**
 * Build a chronological timeline from real ticket fields only. No fabricated
 * events: createdAt → "Ticket created", assignedAgentId → "Assigned…",
 * resolvedAt → "Closed…".
 */
function buildTimeline(
  ticket: TicketRow,
  assignedAgentName: string | null,
  createdByAi: boolean,
): TicketTimelineEvent[] {
  const events: TicketTimelineEvent[] = [];

  events.push({
    dot: "c",
    event: createdByAi ? "Ticket created by AI" : "Ticket created",
    time: formatTimelineTime(ticket.createdAt),
  });

  if (ticket.assignedAgentId) {
    events.push({
      dot: "n",
      event: assignedAgentName
        ? `Assigned to ${assignedAgentName}`
        : "Assigned to support queue",
      time: formatTimelineTime(ticket.updatedAt ?? ticket.createdAt),
    });
  }

  if (
    (ticket.status === "CLOSED" || ticket.status === "RESOLVED") &&
    ticket.resolvedAt
  ) {
    events.push({
      dot: "cl",
      event: ticket.status === "RESOLVED" ? "Ticket resolved" : "Ticket closed",
      time: formatTimelineTime(ticket.resolvedAt),
    });
  }

  return events;
}

/** Real recorded timeline events for a ticket, oldest first. */
async function getTicketTimelineEvents(
  ticketId: string,
): Promise<TicketTimelineEvent[]> {
  const db = getDb();
  const rows = await db
    .select()
    .from(ticketTimelineEvents)
    .where(eq(ticketTimelineEvents.ticketId, ticketId))
    .orderBy(asc(ticketTimelineEvents.createdAt));

  return rows.map((row) => ({
    dot: TIMELINE_EVENT_DOT[row.eventType as TicketTimelineEventType] ?? "n",
    event: row.description,
    time: formatTimelineTime(row.createdAt),
  }));
}

function readClosingInfo(metadata: unknown): TicketClosingInfo {
  const empty: TicketClosingInfo = {
    closingReason: null,
    noteToCustomer: null,
    internalNote: null,
    emailSubject: null,
    emailBody: null,
    emailSent: false,
  };
  if (!isRecord(metadata)) return empty;
  return {
    closingReason: readString(metadata.closingReason),
    noteToCustomer: readString(metadata.noteToCustomer),
    internalNote: readString(metadata.internalNote),
    emailSubject: readString(metadata.closingEmailSubject),
    emailBody: readString(metadata.closingEmailBody),
    emailSent: metadata.closingEmailSent === true,
  };
}

/**
 * Read image attachments stored directly on the ticket (manual creation) from
 * `metadata.attachments`. Each entry must carry a usable public URL. Returns an
 * empty list when nothing is stored so the caller can hide/merge accordingly.
 */
export function readMetadataAttachments(
  metadata: unknown,
): TicketMetadataAttachment[] {
  if (!isRecord(metadata)) return [];
  const raw = metadata.attachments;
  if (!Array.isArray(raw)) return [];

  const out: TicketMetadataAttachment[] = [];
  for (const entry of raw) {
    if (!isRecord(entry)) continue;
    const url = readString(entry.url);
    if (!url) continue;
    const name = readString(entry.name) ?? "image";
    const mime = readString(entry.mime) ?? "image/*";
    out.push({ name, url, mime });
  }
  return out;
}

const IMAGE_MIME_PREFIX = "image/";

function isImageMime(mime: string): boolean {
  return mime.toLowerCase().startsWith(IMAGE_MIME_PREFIX);
}

export async function getTeamName(teamId: string): Promise<string | null> {
  if (!isDbConfigured()) return null;
  const db = getDb();
  const [row] = await db
    .select({ name: teams.name })
    .from(teams)
    .where(eq(teams.id, teamId))
    .limit(1);
  return row?.name ?? null;
}

/**
 * One page of tickets for the team, with status/priority/date/search filters
 * applied server-side (search matches reference, subject, description, or
 * contact name/email) so the client never has to load the full ticket set.
 */
export async function getTicketsPage(
  teamId: string,
  params: TicketsPageParams = {},
): Promise<TicketsPageResult> {
  const pageSize = Math.min(
    Math.max(params.pageSize ?? DEFAULT_TICKETS_PAGE_SIZE, 1),
    MAX_TICKETS_PAGE_SIZE,
  );
  const page = Math.max(params.page ?? 1, 1);

  if (!isDbConfigured()) {
    return { items: [], totalCount: 0, page, pageSize };
  }
  const db = getDb();

  const filters = [eq(tickets.teamId, teamId), eq(tickets.isDeleted, false)];

  const status = params.status ?? "all";
  if (status === "open") filters.push(eq(tickets.status, "OPEN"));
  else if (status === "pending") filters.push(eq(tickets.status, "PENDING"));
  else if (status === "closed") {
    filters.push(inArray(tickets.status, ["CLOSED", "RESOLVED"]));
  }

  const priority = params.priority ?? "all";
  if (priority !== "all") {
    filters.push(eq(tickets.priority, priority));
  }

  const dateFilter = params.dateFilter ?? "all";
  if (dateFilter !== "all") {
    const now = new Date();
    const floor =
      dateFilter === "today"
        ? startOfDay(now)
        : dateFilter === "7"
          ? startOfDay(new Date(now.getTime() - 6 * 86_400_000))
          : startOfDay(new Date(now.getTime() - 29 * 86_400_000));
    filters.push(gte(tickets.createdAt, floor));
  }

  const search = params.search?.trim();
  if (search) {
    const pattern = `%${search}%`;
    filters.push(
      or(
        ilike(tickets.reference, pattern),
        ilike(tickets.subject, pattern),
        ilike(tickets.description, pattern),
        ilike(contacts.name, pattern),
        ilike(contacts.email, pattern),
        ilike(conversations.guestEmail, pattern),
      )!,
    );
  }

  const whereClause = and(...filters);

  // AI/worker tickets rarely carry their own contact_id: fall back to the
  // linked conversation's contact (same team only).
  const contactJoin = and(
    eq(
      contacts.id,
      sql`COALESCE(${tickets.contactId}, ${conversations.contactId})`,
    ),
    eq(contacts.teamId, tickets.teamId),
  );

  const [rows, countRows] = await Promise.all([
    db
      .select({
        ticket: tickets,
        contactName: contacts.name,
        contactEmail: contacts.email,
        guestEmail: conversations.guestEmail,
      })
      .from(tickets)
      .leftJoin(conversations, eq(conversations.id, tickets.conversationId))
      .leftJoin(contacts, contactJoin)
      .where(whereClause)
      .orderBy(desc(tickets.createdAt))
      .limit(pageSize)
      .offset((page - 1) * pageSize),
    db
      .select({ count: sql<number>`count(*)::int` })
      .from(tickets)
      .leftJoin(conversations, eq(conversations.id, tickets.conversationId))
      .leftJoin(contacts, contactJoin)
      .where(whereClause),
  ]);

  // Determine which tickets have customer attachments (for the paperclip
  // icon) — only for the current page, not the whole team's ticket history.
  const conversationIds = rows
    .map((row) => row.ticket.conversationId)
    .filter((id): id is string => id !== null);
  const conversationsWithAttachments =
    await getConversationsWithCustomerAttachments(conversationIds);

  const items = rows.map((row) => {
    const stored = readMetadataCustomer(row.ticket.metadata);
    return {
      ticket: row.ticket,
      contactName: readString(row.contactName) ?? stored.name,
      contactEmail:
        readString(row.contactEmail) ??
        stored.email ??
        readString(row.guestEmail),
      hasAttachments:
        row.ticket.conversationId !== null &&
        conversationsWithAttachments.has(row.ticket.conversationId),
    };
  });

  return { items, totalCount: countRows[0]?.count ?? 0, page, pageSize };
}

/**
 * Return the subset of the given conversation ids that have at least one
 * customer-sent (inbound) message attachment. Empty when none.
 */
async function getConversationsWithCustomerAttachments(
  conversationIds: string[],
): Promise<Set<string>> {
  const result = new Set<string>();
  if (conversationIds.length === 0) return result;
  const db = getDb();

  const inboundSenders = ["user", "visitor", "contact"];
  const rows = await db
    .select({
      conversationId: messages.conversationId,
    })
    .from(messageAttachments)
    .innerJoin(messages, eq(messages.id, messageAttachments.messageId))
    .where(
      and(
        inArray(messages.conversationId, conversationIds),
        inArray(messages.senderType, inboundSenders),
      ),
    );

  for (const row of rows) {
    if (row.conversationId) result.add(row.conversationId);
  }
  return result;
}

/**
 * Compute list stats from ALL non-deleted tickets for the team (independent of
 * the active status filter, so the strip totals stay accurate).
 */
export async function getTicketStats(teamId: string): Promise<TicketStats> {
  const empty: TicketStats = {
    total: 0,
    open: 0,
    pending: 0,
    closedToday: 0,
    avgResolutionHours: null,
  };
  if (!isDbConfigured()) return empty;
  const db = getDb();

  const rows = await db
    .select({
      status: tickets.status,
      createdAt: tickets.createdAt,
      resolvedAt: tickets.resolvedAt,
    })
    .from(tickets)
    .where(and(eq(tickets.teamId, teamId), eq(tickets.isDeleted, false)));

  const startOfToday = new Date();
  startOfToday.setHours(0, 0, 0, 0);

  let open = 0;
  let pending = 0;
  let closedToday = 0;
  let resolutionMsTotal = 0;
  let resolutionCount = 0;

  for (const row of rows) {
    if (row.status === "OPEN") open += 1;
    else if (row.status === "PENDING") pending += 1;

    if (
      (row.status === "CLOSED" || row.status === "RESOLVED") &&
      row.resolvedAt
    ) {
      const resolvedAt = new Date(row.resolvedAt);
      if (resolvedAt >= startOfToday) closedToday += 1;
      const createdAt = new Date(row.createdAt);
      const diff = resolvedAt.getTime() - createdAt.getTime();
      if (diff > 0) {
        resolutionMsTotal += diff;
        resolutionCount += 1;
      }
    }
  }

  return {
    total: rows.length,
    open,
    pending,
    closedToday,
    avgResolutionHours:
      resolutionCount > 0
        ? resolutionMsTotal / resolutionCount / 3_600_000
        : null,
  };
}

export async function getTicketDetail(
  teamId: string,
  ticketId: string,
): Promise<TicketDetail | null> {
  if (!isDbConfigured()) return null;
  const db = getDb();
  const [ticket] = await db
    .select()
    .from(tickets)
    .where(
      and(
        eq(tickets.id, ticketId),
        eq(tickets.teamId, teamId),
        eq(tickets.isDeleted, false),
      ),
    )
    .limit(1);

  if (!ticket) return null;

  const [comments, conversationRow, agentRow] = await Promise.all([
    db
      .select()
      .from(ticketComments)
      .where(eq(ticketComments.ticketId, ticketId))
      .orderBy(desc(ticketComments.createdAt)),
    ticket.conversationId
      ? db
          .select({
            channel: conversations.channel,
            contactId: conversations.contactId,
            guestEmail: conversations.guestEmail,
          })
          .from(conversations)
          .where(eq(conversations.id, ticket.conversationId))
          .limit(1)
      : Promise.resolve(
          [] as {
            channel: string;
            contactId: string | null;
            guestEmail: string | null;
          }[],
        ),
    ticket.assignedAgentId
      ? db
          .select({
            displayName: userProfile.displayName,
            emailId: userProfile.emailId,
          })
          .from(userProfile)
          .where(eq(userProfile.id, ticket.assignedAgentId))
          .limit(1)
      : Promise.resolve([] as { displayName: string | null; emailId: string }[]),
  ]);

  // AI/worker tickets rarely carry their own contact_id: fall back to the
  // linked conversation's contact (same team only).
  const contactId = ticket.contactId ?? conversationRow[0]?.contactId ?? null;
  const contactRow = contactId
    ? await db
        .select()
        .from(contacts)
        .where(and(eq(contacts.id, contactId), eq(contacts.teamId, teamId)))
        .limit(1)
    : [];
  const contact = contactRow[0] ?? null;
  const stored = readMetadataCustomer(ticket.metadata);
  const customer: TicketCustomer = {
    name: readString(contact?.name) ?? stored.name,
    email:
      readString(contact?.email) ??
      stored.email ??
      readString(conversationRow[0]?.guestEmail),
    phone: readString(contact?.phone) ?? stored.phone,
  };
  const conversationChannel = conversationRow[0]?.channel ?? null;
  const channel = ticket.channel ?? conversationChannel;
  const assignedAgentName =
    agentRow[0]?.displayName?.trim() || agentRow[0]?.emailId || null;

  const attachments = await getTicketAttachments(ticket.conversationId);
  const createdByAi = isAiSource(ticket.source);

  // Tickets created before the timeline table shipped have no recorded
  // events — fall back to the synthesized timeline for those.
  const recordedTimeline = await getTicketTimelineEvents(ticketId);
  const timeline =
    recordedTimeline.length > 0
      ? recordedTimeline
      : buildTimeline(ticket, assignedAgentName, createdByAi);

  return {
    ticket,
    contact,
    customer,
    comments,
    channel,
    attachments,
    metadataAttachments: readMetadataAttachments(ticket.metadata),
    collectedFields: readCollectedFields(ticket.metadata),
    aiTrigger: readAiTrigger(ticket.metadata),
    createdByAi,
    assignedAgentName,
    timeline,
    closing: readClosingInfo(ticket.metadata),
    sla: computeTicketSla({
      firstResponseAt: ticket.firstResponseAt,
      firstResponseDueAt: ticket.firstResponseDueAt,
      resolutionDueAt: ticket.resolutionDueAt,
      resolvedAt: ticket.resolvedAt,
    }),
  };
}

/**
 * Real attachments come from the messages of the ticket's linked conversation.
 * Only inbound (customer-sent) message attachments are surfaced. Returns [] when
 * there is no linked conversation or no attachments — the UI hides the section.
 */
async function getTicketAttachments(
  conversationId: string | null,
): Promise<TicketAttachment[]> {
  if (!conversationId) return [];
  const db = getDb();

  const messageRows = await db
    .select({ id: messages.id, senderType: messages.senderType })
    .from(messages)
    .where(eq(messages.conversationId, conversationId))
    .orderBy(asc(messages.createdAt));

  if (messageRows.length === 0) return [];

  // Customer-sent messages only (mirror conversations' inbound direction).
  const inboundSenders = new Set(["user", "visitor", "contact"]);
  const inboundIds = messageRows
    .filter((m) => inboundSenders.has(m.senderType.toLowerCase()))
    .map((m) => m.id);

  if (inboundIds.length === 0) return [];

  const attachmentRows = await db
    .select()
    .from(messageAttachments)
    .where(inArray(messageAttachments.messageId, inboundIds))
    .orderBy(asc(messageAttachments.createdAt));

  return attachmentRows.map((row) => ({
    id: row.id,
    fileName: row.fileName,
    filePath: row.filePath,
    mimeType: row.mimeType,
    fileSize: row.fileSize,
    isImage: isImageMime(row.mimeType),
  }));
}
