import "server-only";

import { and, desc, eq, gte, lte, sql } from "drizzle-orm";

import { getDb, isDbConfigured } from "@/lib/db";
import { auditEvents, userProfile } from "@/lib/db/schema";

/**
 * A single audit-log entry. Every entry is an immutable, append-only record
 * from `audit_events` — written by `logAudit()` at the moment an action
 * happens (see lib/audit/log.ts). Unlike the earlier derived feed, entries
 * here never change or disappear when the underlying business row is later
 * edited or deleted, which is what makes this a real audit trail.
 */
export type AuditEntry = {
  id: string;
  at: Date;
  /** Human display name / email of who performed it, or null for "System". */
  actor: string | null;
  /** Human label, e.g. "Member role changed". */
  action: string;
  /** The affected item / value. */
  detail: string;
  /** Grouping column, e.g. "Members", "Billing", "Roles". */
  category: string;
};

/** Row shape shared by the list and paged queries. */
type AuditRow = {
  id: string;
  at: Date;
  actorName: string | null;
  actorDisplayName: string | null;
  actorEmail: string | null;
  label: string;
  detail: string | null;
  category: string;
};

/**
 * Map a joined `audit_events` row to a feed entry. Actor name prefers the
 * snapshot stored at write time, falling back to the actor's current profile
 * name/email (so an event still shows a name even when only actorId was
 * recorded).
 */
function toEntry(row: AuditRow): AuditEntry {
  return {
    id: row.id,
    at: row.at,
    actor:
      row.actorName?.trim() ||
      row.actorDisplayName?.trim() ||
      row.actorEmail?.trim() ||
      null,
    action: row.label,
    detail: row.detail ?? "",
    category: row.category,
  };
}

const auditSelection = {
  id: auditEvents.id,
  at: auditEvents.createdAt,
  actorName: auditEvents.actorName,
  actorDisplayName: userProfile.displayName,
  actorEmail: userProfile.emailId,
  label: auditEvents.label,
  detail: auditEvents.detail,
  category: auditEvents.category,
} as const;

/**
 * The team's audit trail, newest first, from the append-only `audit_events`
 * table. Unpaginated convenience reader (see getAuditLogPage for the paged,
 * date-filtered variant the UI uses).
 */
export async function getAuditLog(
  teamId: string,
  limit = 100,
): Promise<AuditEntry[]> {
  if (!isDbConfigured() || !teamId) return [];

  const rows = await getDb()
    .select(auditSelection)
    .from(auditEvents)
    .leftJoin(userProfile, eq(auditEvents.actorId, userProfile.id))
    .where(eq(auditEvents.teamId, teamId))
    .orderBy(desc(auditEvents.createdAt))
    .limit(limit);

  return rows.map(toEntry);
}

export const AUDIT_LOG_PAGE_SIZE = 20;

export type AuditLogFilter = {
  /** 1-based page number; defaults to the first page. */
  page?: number;
  /** Inclusive event-date bounds, "yyyy-mm-dd" (UTC). */
  from?: string | null;
  to?: string | null;
};

export type AuditLogPage = {
  items: AuditEntry[];
  /** Total events matching the date filter (across all pages). */
  total: number;
  /** The 1-based page actually served (clamped to ≥ 1). */
  page: number;
  pageCount: number;
  pageSize: number;
};

/**
 * One page of a team's audit trail, newest first, optionally bounded by event
 * date — plus the total row count for the same filter so the UI can render
 * pagination. Server-side paginated (20 per page) against `audit_events`.
 */
export async function getAuditLogPage(
  teamId: string,
  filter: AuditLogFilter = {},
): Promise<AuditLogPage> {
  const pageSize = AUDIT_LOG_PAGE_SIZE;
  const page = Math.max(1, Math.floor(filter.page ?? 1));

  if (!isDbConfigured() || !teamId) {
    return { items: [], total: 0, page, pageCount: 1, pageSize };
  }

  const db = getDb();
  const conditions = [eq(auditEvents.teamId, teamId)];
  if (filter.from) {
    conditions.push(
      gte(auditEvents.createdAt, new Date(`${filter.from}T00:00:00.000Z`)),
    );
  }
  if (filter.to) {
    conditions.push(
      lte(auditEvents.createdAt, new Date(`${filter.to}T23:59:59.999Z`)),
    );
  }
  const where = and(...conditions);

  const [rows, countRows] = await Promise.all([
    db
      .select(auditSelection)
      .from(auditEvents)
      .leftJoin(userProfile, eq(auditEvents.actorId, userProfile.id))
      .where(where)
      .orderBy(desc(auditEvents.createdAt))
      .limit(pageSize)
      .offset((page - 1) * pageSize),
    db
      .select({ count: sql<number>`count(*)::int` })
      .from(auditEvents)
      .where(where),
  ]);

  const total = countRows[0]?.count ?? 0;
  return {
    items: rows.map(toEntry),
    total,
    page,
    pageCount: Math.max(1, Math.ceil(total / pageSize)),
    pageSize,
  };
}
