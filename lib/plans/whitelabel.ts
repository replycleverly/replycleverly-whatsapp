import "server-only";

import { and, eq, sql } from "drizzle-orm";

import { getDb } from "@/lib/db";
import { isOrgSubscribed } from "@/lib/plans/addons";
import {
  organizations,
  planPermissions,
  planPermissionsAssignment,
} from "@/lib/db/schema";

const WHITELABEL_PERMISSION_CODE = "whitelabel_enabled";

/**
 * Whether the plan includes whitelabel, from the `whitelabel_enabled` plan
 * permission (the plan's assignment, falling back to the catalog default).
 * Included plans store the literal `true` and nothing else: the widget worker
 * (rc-widget-websocket/utils/supabase.ts) reads `'true'`, so any other
 * spelling would unlock the dashboard but not the live widget. A plan without
 * it can still buy the $25/mo add-on (see resolveOrgWhitelabelState).
 */
export async function isWhitelabelIncludedInPlan(
  planId: string,
): Promise<boolean> {
  const db = getDb();

  const [row] = await db
    .select({
      value:
        sql<string>`lower(trim(COALESCE(${planPermissionsAssignment.limitValue}, ${planPermissions.defaultValue}, '')))`.as(
          "value",
        ),
    })
    .from(planPermissions)
    .leftJoin(
      planPermissionsAssignment,
      and(
        eq(planPermissionsAssignment.permissionCode, planPermissions.permissionCode),
        eq(planPermissionsAssignment.planId, planId),
        eq(planPermissionsAssignment.isActive, true),
      ),
    )
    .where(
      and(
        eq(planPermissions.permissionCode, WHITELABEL_PERMISSION_CODE),
        eq(planPermissions.isActive, true),
      ),
    )
    .limit(1);

  return row?.value === "true";
}

/** Resolved whitelabel state for an organization. */
export type OrgWhitelabelState = {
  /** True when the plan includes whitelabel (`whitelabel_enabled` = true). */
  included: boolean;
  /** True when the org holds an active $25/mo whitelabel add-on subscription. */
  hasAddon: boolean;
  /**
   * True when branding may be removed right now — either the plan includes it
   * out of the box, or the org holds the paid add-on.
   */
  active: boolean;
  /**
   * True when buying the add-on would unlock whitelabel — i.e. the org is on a
   * paid plan (the same rule checkout enforces), doesn't get it included and
   * hasn't bought it yet.
   */
  purchasable: boolean;
};

/**
 * Resolve an organization's whitelabel state. Whitelabel is org-level (not
 * per-business): the plan's `whitelabel_enabled` mode plus the org's add-on
 * subscription (`organizations.stripeWhitelabelSubscriptionId`, kept in sync
 * by the billing webhook) together decide whether branding may be removed and
 * whether a purchase would unlock it.
 */
export async function resolveOrgWhitelabelState(
  orgId: string,
): Promise<OrgWhitelabelState> {
  const db = getDb();

  const [row] = await db
    .select({
      hasSubscription: organizations.stripeWhitelabelSubscriptionId,
      planId: organizations.orgPlanId,
    })
    .from(organizations)
    .where(eq(organizations.id, orgId))
    .limit(1);

  const planId = row?.planId ?? "free";
  const hasAddon = Boolean(row?.hasSubscription);
  const included = await isWhitelabelIncludedInPlan(planId);
  // A paid add-on always unlocks it: checkout (branding-checkout) sells it to
  // any paid plan, and Billing already reports it "Active" from the
  // subscription alone, so gating on the plan's mode here left customers who
  // had paid with the toggle locked.
  const active = included || hasAddon;
  const purchasable = !included && !hasAddon && isOrgSubscribed(planId);

  return { included, hasAddon, active, purchasable };
}

/**
 * Whether the org may remove the "Powered by ReplyCleverly" branding right
 * now. Convenience wrapper over {@link resolveOrgWhitelabelState}.
 */
export async function isWhitelabelActiveForOrg(
  orgId: string,
): Promise<boolean> {
  return (await resolveOrgWhitelabelState(orgId)).active;
}
