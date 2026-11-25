import "server-only";

import { sql } from "drizzle-orm";

import type { DbClient, DbTransaction } from "@/lib/db";

/**
 * Attribution for the DB-trigger-generated ticket timeline. Ticket creation,
 * status/priority/assignment changes, soft deletes, and comments are logged
 * by AFTER triggers (see drizzle/ticket_db_offload_migration.sql); those
 * triggers read these transaction-local settings so dashboard actions stay
 * attributable (actor / IP / user agent), while writes from outside the app
 * simply log as 'system'.
 *
 * Must be called INSIDE the transaction that performs the ticket write —
 * set_config(..., is_local => true) is scoped to the transaction and
 * evaporates at commit/rollback.
 */
export async function setTicketAuditContext(
  db: DbClient | DbTransaction,
  input: {
    actorId?: string | null;
    ipAddress?: string | null;
    userAgent?: string | null;
  },
): Promise<void> {
  await db.execute(sql`
    select
      set_config('app.actor_id', ${input.actorId ?? ""}, true),
      set_config('app.ip_address', ${input.ipAddress ?? ""}, true),
      set_config('app.user_agent', ${input.userAgent ?? ""}, true)
  `);
}
