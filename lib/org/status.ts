import "server-only";

import { eq } from "drizzle-orm";

import { getDb, type DbClient, type DbTransaction } from "@/lib/db";
import { organizations } from "@/lib/db/schema";

/**
 * The org-wide kill flag, read from one place.
 *
 * `organizations.is_deleted` is set when the org owner deletes their account
 * (lib/org/deletion.ts). It is not a display flag — it is the tenant's off
 * switch, and every path that can act on behalf of an org has to honour it:
 *
 *   - lib/profile/queries.ts   the dashboard session (and everything built on
 *                              it: resolveActiveContext, every API route)
 *   - lib/access/route-guard.ts  route + server-action permission loading
 *   - lib/integrations/api-auth.ts  public API keys
 *   - lib/billing/skipcash-billing.ts  checkout, webhook, renewal cron
 *
 * Those two auth entry points read the column inline (they already fetch the
 * org row, and one of them runs without a Drizzle connection); this helper is
 * for callers that only have an org id.
 */

/** Shown wherever a deleted org's session or key is turned away. */
export const ORG_DELETED_MESSAGE =
  "This account has been deleted. Contact support if this is unexpected.";

/**
 * True when the organization is soft-deleted.
 *
 * Fails CLOSED: a missing org row reads as deleted. An org id that resolves to
 * nothing is not a live tenant, and treating the unknown case as "allowed" is
 * how a lockout turns back into an open door.
 */
export async function isOrgDeleted(
  orgId: string,
  db: DbClient | DbTransaction = getDb(),
): Promise<boolean> {
  const [row] = await db
    .select({ isDeleted: organizations.isDeleted })
    .from(organizations)
    .where(eq(organizations.id, orgId))
    .limit(1);
  return row?.isDeleted !== false;
}
