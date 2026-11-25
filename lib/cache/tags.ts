import "server-only";

/**
 * Cache tags for `unstable_cache` entries that outlive a single request.
 *
 * Only reads that are shared across users or expensive to recompute belong
 * behind these — per-request deduplication is React `cache()`'s job, not this
 * one. Keep the tag next to the thing that invalidates it: if you add a writer
 * for cached data, it must call `revalidateTag` with the matching tag, or the
 * UI will keep serving the old value until the TTL lapses.
 */

/**
 * The permission_slug_hierarchy table. Global reference data with NO
 * application writer — new implications are inserted straight into the
 * database — so nothing revalidates this tag today. It exists so a future
 * admin screen (or a one-off script) can bust the cache without a redeploy,
 * and so the TTL is a safety net rather than the only mechanism.
 */
export const PERMISSION_HIERARCHY_TAG = "permission-slug-hierarchy";

/**
 * Plan entitlement reference data (plan_permissions +
 * plan_permissions_assignment). Shared by every tenant on a plan; changes only
 * when the platform admin edits plan configuration.
 */
export const PLAN_LIMITS_TAG = "plan-limits";

/** Pooled per-org usage (credits + storage). One tag per organization. */
export function accountUsageTag(orgId: string): string {
  return `account-usage:${orgId}`;
}
