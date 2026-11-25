import "server-only";

import { and, asc, count, desc, eq, ilike, inArray, lt, or } from "drizzle-orm";

import { getDb, isDbConfigured } from "@/lib/db";
import {
  contacts,
  conversations,
  messages,
  type ContactRow,
} from "@/lib/db/schema";

const CONTACTS_PAGE_SIZE = 50;
const HISTORY_LIMIT = 20;
const LAST_DISCUSSION_MESSAGE_LIMIT = 60;

/**
 * Opaque keyset cursor for contact pages: the (created_at, id) of the last
 * row of the previous page, base64url-encoded. Rows are ordered by
 * (created_at DESC, id DESC) — id is the tiebreaker so contacts created in
 * the same millisecond can't be skipped or repeated across pages. Unlike an
 * OFFSET, the cursor stays correct when rows are inserted/deleted between
 * page fetches.
 */
type ContactsCursor = { t: string; id: string };

function encodeContactsCursor(cursor: ContactsCursor): string {
  return Buffer.from(JSON.stringify(cursor), "utf8").toString("base64url");
}

function decodeContactsCursor(
  cursor: string | null | undefined,
): ContactsCursor | null {
  if (!cursor) return null;
  try {
    const parsed = JSON.parse(
      Buffer.from(cursor, "base64url").toString("utf8"),
    ) as ContactsCursor;
    if (
      typeof parsed?.t === "string" &&
      typeof parsed?.id === "string" &&
      !Number.isNaN(Date.parse(parsed.t))
    ) {
      return parsed;
    }
  } catch {
    // Malformed/tampered cursor — treat as "first page".
  }
  return null;
}

export type ContactsPage = {
  items: ContactRow[];
  /** Cursor for the next page, or null when this is the last one. */
  nextCursor: string | null;
  /** Total contacts matching the search (team-wide, across all pages). */
  totalCount: number;
};

/**
 * One page of non-deleted contacts for a team, newest first, with optional
 * case-insensitive search across name / email / phone — both applied
 * server-side. Cursor-based (keyset) pagination: pass the previous page's
 * `nextCursor` to get the next one.
 */
export async function getContactsPage(
  teamId: string,
  opts: { search?: string; cursor?: string | null } = {},
): Promise<ContactsPage> {
  if (!isDbConfigured()) return { items: [], nextCursor: null, totalCount: 0 };

  const db = getDb();

  const filters = [eq(contacts.teamId, teamId), eq(contacts.isDeleted, false)];

  const trimmed = opts.search?.trim();
  if (trimmed) {
    const pattern = `%${trimmed}%`;
    const match = or(
      ilike(contacts.name, pattern),
      ilike(contacts.email, pattern),
      ilike(contacts.phone, pattern),
    );
    if (match) filters.push(match);
  }

  const cursor = decodeContactsCursor(opts.cursor);
  const pageFilters = [...filters];
  if (cursor) {
    const cursorCreatedAt = new Date(cursor.t);
    const after = or(
      lt(contacts.createdAt, cursorCreatedAt),
      and(
        eq(contacts.createdAt, cursorCreatedAt),
        lt(contacts.id, cursor.id),
      ),
    );
    if (after) pageFilters.push(after);
  }

  // Fetch one extra row purely to learn whether a next page exists.
  const [rows, [totals]] = await Promise.all([
    db
      .select()
      .from(contacts)
      .where(and(...pageFilters))
      .orderBy(desc(contacts.createdAt), desc(contacts.id))
      .limit(CONTACTS_PAGE_SIZE + 1),
    db
      .select({ value: count() })
      .from(contacts)
      .where(and(...filters)),
  ]);

  const items = rows.slice(0, CONTACTS_PAGE_SIZE);
  const last = items[items.length - 1];
  const nextCursor =
    rows.length > CONTACTS_PAGE_SIZE && last
      ? encodeContactsCursor({ t: last.createdAt.toISOString(), id: last.id })
      : null;

  return { items, nextCursor, totalCount: totals?.value ?? items.length };
}

export async function getContactById(
  teamId: string,
  contactId: string,
): Promise<ContactRow | null> {
  if (!isDbConfigured()) return null;

  const db = getDb();
  const [row] = await db
    .select()
    .from(contacts)
    .where(
      and(
        eq(contacts.id, contactId),
        eq(contacts.teamId, teamId),
        eq(contacts.isDeleted, false),
      ),
    )
    .limit(1);
  return row ?? null;
}

export type ContactConversationThread = {
  id: string;
  channel: string;
  title: string;
  preview: string;
  createdAt: Date;
};

export type ContactDiscussionMessage = {
  id: string;
  direction: "in" | "out";
  text: string;
  createdAt: Date;
};

export type ContactDetail = {
  conversationCount: number;
  threads: ContactConversationThread[];
  lastDiscussion: {
    conversationId: string;
    date: Date;
    messages: ContactDiscussionMessage[];
  } | null;
};

function messageDirection(senderType: string): "in" | "out" {
  const type = senderType.toLowerCase();
  if (type === "user" || type === "visitor" || type === "contact") {
    return "in";
  }
  return "out";
}

/**
 * Read-only detail bundle for a single contact's conversation history.
 * Returns the contact's conversations (newest first) with a preview line, plus
 * the full message thread for the most recent conversation ("Last Discussion").
 */
export async function getContactDetail(
  teamId: string,
  contactId: string,
): Promise<ContactDetail> {
  const empty: ContactDetail = {
    conversationCount: 0,
    threads: [],
    lastDiscussion: null,
  };

  if (!isDbConfigured()) return empty;

  const db = getDb();

  const convoRows = await db
    .select({
      id: conversations.id,
      channel: conversations.channel,
      status: conversations.status,
      escalationSummary: conversations.escalationSummary,
      createdAt: conversations.createdAt,
    })
    .from(conversations)
    .where(
      and(
        eq(conversations.teamId, teamId),
        eq(conversations.contactId, contactId),
      ),
    )
    .orderBy(desc(conversations.createdAt))
    .limit(HISTORY_LIMIT);

  if (convoRows.length === 0) return empty;

  const convoIds = convoRows.map((c) => c.id);

  // First user/visitor message per conversation drives the preview line.
  const previewRows = await db
    .select({
      conversationId: messages.conversationId,
      content: messages.content,
      senderType: messages.senderType,
      createdAt: messages.createdAt,
    })
    .from(messages)
    .where(
      and(
        inArray(messages.conversationId, convoIds),
        eq(messages.isInternal, false),
      ),
    )
    .orderBy(asc(messages.createdAt));

  const previewByConvo = new Map<string, string>();
  for (const row of previewRows) {
    if (!previewByConvo.has(row.conversationId)) {
      previewByConvo.set(row.conversationId, row.content.trim());
    }
  }

  const threads: ContactConversationThread[] = convoRows.map((c) => {
    const preview =
      previewByConvo.get(c.id) ?? c.escalationSummary?.trim() ?? "";
    const title =
      c.escalationSummary?.trim() ||
      (preview ? preview.slice(0, 60) : "Conversation");
    return {
      id: c.id,
      channel: c.channel,
      title,
      preview,
      createdAt: c.createdAt,
    };
  });

  const latest = convoRows[0]!;

  const lastMessages = await db
    .select({
      id: messages.id,
      content: messages.content,
      senderType: messages.senderType,
      createdAt: messages.createdAt,
    })
    .from(messages)
    .where(
      and(
        eq(messages.conversationId, latest.id),
        eq(messages.isInternal, false),
      ),
    )
    .orderBy(asc(messages.createdAt))
    .limit(LAST_DISCUSSION_MESSAGE_LIMIT);

  return {
    conversationCount: convoRows.length,
    threads,
    lastDiscussion: {
      conversationId: latest.id,
      date: latest.createdAt,
      messages: lastMessages.map((m) => ({
        id: m.id,
        direction: messageDirection(m.senderType),
        text: m.content,
        createdAt: m.createdAt,
      })),
    },
  };
}
