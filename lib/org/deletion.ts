import "server-only";

import { and, eq } from "drizzle-orm";

import { disableBillingForOrg } from "@/lib/billing/skipcash-billing";
import { getDb, isDbConfigured } from "@/lib/db";
import { organizations, teams } from "@/lib/db/schema";

/**
 * Organization soft-delete.
 *
 * The organization IS the tenant: teams, members, conversations, knowledge and
 * billing all hang off it. Deleting the owner's account therefore has to
 * retire the org too, or the tenant carries on running — members keep signing
 * in, the widget keeps answering, and the card on file keeps getting charged
 * every month for an account its owner believes is gone.
 *
 * Soft, not hard: invoices, conversations and audit rows all FK to org_id, and
 * a hard DELETE would cascade away billing history we have to retain. So the
 * org row stays and `is_deleted` becomes the org-wide kill flag that every
 * access path checks (see lib/org/status.ts for the full list).
 */

/** Why an org was deleted — recorded verbatim in `comment_on_deleted`. */
export type OrgDeletionReason = {
  /**
   * Prose explanation stored on the org row. It outlives the deleted auth
   * user and is the only record of the cause left behind, so write it for
   * whoever reads it in six months: who acted, through which path, and why.
   */
  comment: string;
  /** user_profile.id to stamp on the teams' `deleted_by`; null for automated runs. */
  actorId?: string | null;
};

export type OrgDeletionResult = {
  /** False when the org was already deleted (or does not exist) — a no-op. */
  deleted: boolean;
  /** Teams retired alongside the org. */
  teamsDeleted: number;
  /** Subscriptions cancelled by the billing teardown. */
  subscriptionsCancelled: number;
  /**
   * Non-fatal problems (a subscription that would not cancel, say). The org is
   * still marked deleted when this is non-empty — access must be cut off even
   * if some teardown step needs a retry — so surface these to the caller's log
   * rather than treating them as a failure.
   */
  warnings: string[];
};

/**
 * Retire an organization: stop its billing, close its businesses, flag the org.
 *
 * Ordering is deliberate. Billing goes FIRST, because that is the step with a
 * real-world side effect (a charge) and the one worth retrying if it fails.
 * The `is_deleted` flag goes LAST, so an interrupted run leaves an org that is
 * still reachable but no longer billable — recoverable — rather than one that
 * is locked out but still being charged, which nobody would notice until the
 * card statement arrives.
 *
 * Idempotent: re-running on an already-deleted org changes nothing and reports
 * `deleted: false`.
 */
export async function softDeleteOrganization(
  orgId: string,
  reason: OrgDeletionReason,
): Promise<OrgDeletionResult> {
  const result: OrgDeletionResult = {
    deleted: false,
    teamsDeleted: 0,
    subscriptionsCancelled: 0,
    warnings: [],
  };

  if (!isDbConfigured() || !orgId) {
    result.warnings.push("Database is not configured.");
    return result;
  }

  const db = getDb();

  const [org] = await db
    .select({ id: organizations.id, isDeleted: organizations.isDeleted })
    .from(organizations)
    .where(eq(organizations.id, orgId))
    .limit(1);

  if (!org || org.isDeleted) {
    return result;
  }

  // 1. Billing teardown: cancel every subscription and destroy the card token
  //    so no future charge is possible for this org.
  try {
    const billing = await disableBillingForOrg(orgId);
    result.subscriptionsCancelled = billing.cancelled;
    result.warnings.push(...billing.errors);
  } catch (error) {
    result.warnings.push(
      `billing teardown: ${error instanceof Error ? error.message : "unknown error"}`,
    );
  }

  const now = new Date();

  // 2. Retire the businesses. `is_deleted` is the audit flag, but the three
  //    columns beside it are what the chat worker actually reads — it gates
  //    on is_active / status / channels_enabled, not on is_deleted — so
  //    clearing all four is what takes the widget and every messaging channel
  //    off the air without waiting on a worker deploy.
  try {
    const retired = await db
      .update(teams)
      .set({
        isDeleted: true,
        deletedAt: now,
        deletedBy: reason.actorId ?? null,
        isActive: false,
        // status_values_enum has no "DELETED" member; SUSPENDED_BY_ORG is the
        // one that means "the tenant did this to itself", which is exactly
        // what an owner deleting their account is.
        status: "SUSPENDED_BY_ORG",
        channelsEnabled: false,
        updatedAt: now,
      })
      .where(and(eq(teams.orgId, orgId), eq(teams.isDeleted, false)))
      .returning({ id: teams.id });
    result.teamsDeleted = retired.length;
  } catch (error) {
    result.warnings.push(
      `teams: ${error instanceof Error ? error.message : "unknown error"}`,
    );
  }

  // 3. Flag the org. Everything downstream — dashboard sessions, API keys,
  //    checkout, the billing cron — keys off this one column.
  await db
    .update(organizations)
    .set({
      isDeleted: true,
      deletedAt: now,
      commentOnDeleted: reason.comment,
      // `is_active` predates this flag and already gates the vendor-client
      // limit, team-detail and SSO lookups; clearing it too means those keep
      // working as written instead of each needing its own is_deleted clause.
      isActive: false,
      updatedAt: now,
      updatedBy: reason.actorId ?? null,
    })
    .where(eq(organizations.id, orgId));

  result.deleted = true;
  return result;
}
