import "server-only";

import { and, desc, eq, ilike, or, sql } from "drizzle-orm";

import { getDb } from "@/lib/db";
import { contacts } from "@/lib/db/schema";

import { tagCondition } from "./audience";

export const CONTACTS_PAGE_SIZE = 50;

export type WaContactFilter = {
  q?: string;
  tag?: string;
  status?: "opted_in" | "opted_out" | "unknown";
  page?: number;
};

/** One page of the team's contacts with their WhatsApp opt-in, plus status totals. */
export async function getWaContacts(teamId: string, f: WaContactFilter) {
  const db = getDb();
  const page = Math.max(1, f.page ?? 1);
  const q = f.q?.trim();
  const where = and(
    eq(contacts.teamId, teamId),
    eq(contacts.isDeleted, false),
    f.status ? eq(contacts.waOptInStatus, f.status) : undefined,
    f.tag ? tagCondition([f.tag]) : undefined,
    q
      ? or(
          ilike(contacts.name, `%${q}%`),
          ilike(contacts.phone, `%${q}%`),
          ilike(contacts.email, `%${q}%`),
        )
      : undefined,
  );

  const [rows, [total], [counts]] = await Promise.all([
    db
      .select({
        id: contacts.id,
        name: contacts.name,
        phone: contacts.phone,
        email: contacts.email,
        tags: contacts.tags,
        status: contacts.waOptInStatus,
        optInAt: contacts.waOptInAt,
        optInSource: contacts.waOptInSource,
        optedOutAt: contacts.waOptedOutAt,
      })
      .from(contacts)
      .where(where)
      .orderBy(desc(contacts.createdAt))
      .limit(CONTACTS_PAGE_SIZE)
      .offset((page - 1) * CONTACTS_PAGE_SIZE),
    db.select({ n: sql<number>`count(*)::int` }).from(contacts).where(where),
    db
      .select({
        optedIn: sql<number>`count(*) filter (where ${contacts.waOptInStatus} = 'opted_in')::int`,
        optedOut: sql<number>`count(*) filter (where ${contacts.waOptInStatus} = 'opted_out')::int`,
        unknown: sql<number>`count(*) filter (where ${contacts.waOptInStatus} = 'unknown' and ${contacts.phone} is not null)::int`,
      })
      .from(contacts)
      .where(and(eq(contacts.teamId, teamId), eq(contacts.isDeleted, false))),
  ]);

  return {
    rows,
    total: total?.n ?? 0,
    page,
    pages: Math.max(1, Math.ceil((total?.n ?? 0) / CONTACTS_PAGE_SIZE)),
    counts: counts ?? { optedIn: 0, optedOut: 0, unknown: 0 },
  };
}
