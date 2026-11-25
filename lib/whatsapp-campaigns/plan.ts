import "server-only";

import { and, eq, inArray, isNull, ne, sql } from "drizzle-orm";

import { getDb } from "@/lib/db";
import { campaigns, contacts } from "@/lib/db/schema";

/**
 * WhatsApp Campaigns is part of the service for every customer: there is no plan gate and no ceiling
 * on contacts or campaigns here (Meta's own messaging limits on the WhatsApp number still apply).
 * These counters only feed the Overview numbers.
 */

/** Contacts held for WhatsApp campaigns: anyone with an opt-in decision recorded. */
export async function countWaContacts(teamId: string): Promise<number> {
  const [r] = await getDb()
    .select({ n: sql<number>`count(*)::int` })
    .from(contacts)
    .where(
      and(
        eq(contacts.teamId, teamId),
        eq(contacts.isDeleted, false),
        ne(contacts.waOptInStatus, "unknown"),
      ),
    );
  return r?.n ?? 0;
}

function startOfMonthUtc(now = new Date()): Date {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
}

/** WhatsApp campaigns started or scheduled this calendar month (drafts don't count). */
export async function countBroadcastsThisMonth(teamId: string): Promise<number> {
  const [r] = await getDb()
    .select({ n: sql<number>`count(*)::int` })
    .from(campaigns)
    .where(
      and(
        eq(campaigns.teamId, teamId),
        eq(campaigns.channel, "WHATSAPP"),
        eq(campaigns.isDeleted, false),
        isNull(campaigns.automationId), // automated sends are not "campaigns you launched"
        inArray(campaigns.status, ["SCHEDULED", "SENDING", "SENT", "PAUSED", "FAILED"]),
        sql`coalesce(${campaigns.startedAt}, ${campaigns.scheduledAt}, ${campaigns.createdAt}) >= ${startOfMonthUtc().toISOString()}::timestamptz`,
      ),
    );
  return r?.n ?? 0;
}
