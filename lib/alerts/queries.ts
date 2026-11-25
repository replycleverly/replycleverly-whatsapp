import "server-only";

import { and, count, desc, eq, ilike, inArray, lt, or } from "drizzle-orm";

import { getDb, isDbConfigured } from "@/lib/db";
import { alerts, type AlertRow } from "@/lib/db/schema";
import {
  ALERT_CATEGORY_ORDER,
  ALERT_CATEGORY_TYPES,
  categoryForAlertType,
  type AlertCategory,
} from "@/lib/alerts/categories";

export const ALERTS_PAGE_SIZE = 25;

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * The pagination cursor is the last alert id of the previous page. Alert ids
 * are UUIDv7 (time-ordered), so `id` gives a stable, unique sort key that
 * matches creation order — unlike a `createdAt` cursor, it can't skip or
 * duplicate rows on timestamp ties, and new alerts arriving between requests
 * never shift the window.
 */
function parseAlertsCursor(cursor: string | null | undefined): string | null {
  if (!cursor || !UUID_PATTERN.test(cursor)) return null;
  return cursor;
}

export type AlertsPageOptions = {
  onlyUnread?: boolean;
  category?: AlertCategory | null;
  search?: string;
  cursor?: string | null;
  limit?: number;
};

export type AlertsPageResult = {
  items: AlertRow[];
  /** Cursor for the next (older) page, or null when this is the last page. */
  nextCursor: string | null;
};

export async function getAlertsPage(
  teamId: string,
  options: AlertsPageOptions = {},
): Promise<AlertsPageResult> {
  if (!isDbConfigured()) return { items: [], nextCursor: null };
  const limit = options.limit ?? ALERTS_PAGE_SIZE;
  const db = getDb();

  const filters = [eq(alerts.teamId, teamId)];
  if (options.onlyUnread) filters.push(eq(alerts.isRead, false));
  if (options.category) {
    filters.push(inArray(alerts.type, ALERT_CATEGORY_TYPES[options.category]));
  }
  const search = options.search?.trim();
  if (search) {
    const pattern = `%${search}%`;
    filters.push(
      or(ilike(alerts.title, pattern), ilike(alerts.body, pattern))!,
    );
  }
  const cursor = parseAlertsCursor(options.cursor);
  if (cursor) filters.push(lt(alerts.id, cursor));

  // Fetch one extra row to know whether an older page exists.
  const rows = await db
    .select()
    .from(alerts)
    .where(and(...filters))
    .orderBy(desc(alerts.id))
    .limit(limit + 1);

  const items = rows.slice(0, limit);
  const nextCursor =
    rows.length > limit ? (items[items.length - 1]?.id ?? null) : null;
  return { items, nextCursor };
}

export async function getUnreadAlertCount(teamId: string): Promise<number> {
  if (!isDbConfigured()) return 0;
  const db = getDb();
  const [row] = await db
    .select({ value: count() })
    .from(alerts)
    .where(and(eq(alerts.teamId, teamId), eq(alerts.isRead, false)));
  return row?.value ?? 0;
}

export type AlertCategoryCounts = Record<AlertCategory, number>;

function emptyCategoryCounts(): AlertCategoryCounts {
  return ALERT_CATEGORY_ORDER.reduce((acc, category) => {
    acc[category] = 0;
    return acc;
  }, {} as AlertCategoryCounts);
}

/**
 * Count alerts per UI category for a team. Counts every alert (not just unread)
 * so the filter bar reflects what the list can show. The mapping is done in TS
 * against the raw `type` so the five mockup buckets are always representable.
 */
export async function getAlertCategoryCounts(
  teamId: string,
): Promise<AlertCategoryCounts> {
  const counts = emptyCategoryCounts();
  if (!isDbConfigured()) return counts;
  const db = getDb();
  const rows = await db
    .select({ type: alerts.type, value: count() })
    .from(alerts)
    .where(eq(alerts.teamId, teamId))
    .groupBy(alerts.type);
  for (const row of rows) {
    counts[categoryForAlertType(row.type)] += row.value;
  }
  return counts;
}
