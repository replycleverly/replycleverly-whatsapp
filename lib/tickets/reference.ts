import "server-only";

import { eq } from "drizzle-orm";

import { getDb } from "@/lib/db";
import { teamTicketCounters } from "@/lib/db/schema";
import type { TicketCounterState } from "@/lib/customer-service/types";

/**
 * Ticket reference generation lives in the DATABASE, not here: the
 * `create_team_ticket_number(team_id, leading)` function claims the next
 * number from team_ticket_counters (atomic, race-safe) and formats it with
 * the prefix from teams.customer_service_config, and the BEFORE INSERT
 * trigger `trg_tickets_set_reference` applies it to any ticket inserted
 * without a reference — from this app or anywhere else. See
 * drizzle/ticket_db_offload_migration.sql. App code should simply insert
 * tickets without a reference.
 */

/**
 * Whether numbering has started for a team (counter row exists) and, if so,
 * the number the next ticket will receive. Used by the Customer Service
 * settings to lock the start-number field once numbering is live.
 */
export async function getTicketCounterState(
  teamId: string,
): Promise<TicketCounterState> {
  const db = getDb();
  const [row] = await db
    .select({ nextNumber: teamTicketCounters.nextNumber })
    .from(teamTicketCounters)
    .where(eq(teamTicketCounters.teamId, teamId))
    .limit(1);
  if (!row) return { initiated: false, nextNumber: null };
  return { initiated: true, nextNumber: Number(row.nextNumber) };
}
