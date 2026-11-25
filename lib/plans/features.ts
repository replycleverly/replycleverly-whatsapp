"use server";

import { and, eq, inArray, like } from "drizzle-orm";

import { getDb, isDbConfigured } from "@/lib/db";
import {
  organizations,
  planPermissions,
  planPermissionsAssignment,
} from "@/lib/db/schema";
import { getDashboardAuthSession } from "@/lib/auth/queries";
import {
  featuresWith,
  PLAN_ORDER,
  type FeatureKey,
  type FeatureMinPlans,
  type PlanFeatures,
} from "@/lib/plans/entitlements";
import {
  fetchFeatureMinPlans,
  fetchPlanFeaturesFromDb,
  fetchPlanPermissionGate,
} from "@/lib/plans/limits";

export type CurrentPlanFeatures = {
  /** The resolved org plan id (e.g. "free", "starter"). */
  planId: string;
  /** The full feature matrix for that plan. */
  features: PlanFeatures;
  /** Lowest plan that includes each feature, for upgrade copy. */
  minPlans: FeatureMinPlans;
};

/**
 * Resolves the current organization's plan and returns its full feature matrix.
 *
 * Org-scoped: resolves the org via {@link getDashboardAuthSession}, reads
 * `organizations.org_plan_id`, then resolves the matrix DATA-DRIVEN from the
 * plan_permissions tables. With no session/org (nothing to be entitled to) every
 * feature is off; when the database is not configured or unreadable, the
 * resolvers fail open (see lib/plans/limits.ts).
 */
export async function fetchCurrentPlanFeatures(): Promise<CurrentPlanFeatures> {
  if (!isDbConfigured()) {
    return { planId: "free", features: featuresWith(true), minPlans: {} };
  }

  const session = await getDashboardAuthSession();
  const orgId = session?.orgId;
  if (!orgId) {
    return {
      planId: "free",
      features: featuresWith(false),
      minPlans: await fetchFeatureMinPlans(),
    };
  }

  const db = getDb();
  const rows = await db
    .select({ orgPlanId: organizations.orgPlanId })
    .from(organizations)
    .where(eq(organizations.id, orgId))
    .limit(1);

  const planId = rows[0]?.orgPlanId ?? "free";

  // Neither resolver throws; they share one cached read of the permission table.
  const [features, minPlans] = await Promise.all([
    fetchPlanFeaturesFromDb(planId),
    fetchFeatureMinPlans(),
  ]);
  return { planId, features, minPlans };
}

/**
 * Plan gate for a MUTATION, keyed off an explicit org id.
 *
 * Returns null when the org's plan includes the feature, or an `{ error }` to
 * hand straight back to the caller — the same shape as
 * `requireActionPermission`, so an action gates with one line:
 *
 *   const locked = await requirePlanFeature(orgId, "rolesPermissions");
 *   if (locked) return locked;
 *
 * WHY THIS EXISTS SEPARATELY FROM THE PAGE GATE: rendering a page behind
 * `resolvePlanLock` hides the UI, it does not close the door. Server actions
 * are POST endpoints that can be invoked without ever loading that page, so a
 * paid feature whose only gate is the page render is not actually paid for.
 * Every action that CREATES something a plan is supposed to unlock needs this
 * too.
 *
 * Takes an explicit orgId rather than reading the session (as
 * {@link fetchCurrentPlanFeatures} does) so the plan checked is always the
 * same org the action is mutating.
 *
 * Fails OPEN on an unresolvable plan: a database hiccup must not lock paying
 * customers out of managing their own team. The permission layer
 * (`canAddMembers` and friends) still gates who may act at all — this only
 * decides whether the org's plan includes the feature.
 */
export async function requirePlanFeature(
  orgId: string | null | undefined,
  featureKey: FeatureKey,
): Promise<{ error: string } | null> {
  if (!orgId || !isDbConfigured()) return null;

  let features: PlanFeatures;
  try {
    const db = getDb();
    const [org] = await db
      .select({ orgPlanId: organizations.orgPlanId })
      .from(organizations)
      .where(eq(organizations.id, orgId))
      .limit(1);
    if (!org) return null;
    features = await fetchPlanFeaturesFromDb(org.orgPlanId ?? "free");
  } catch {
    return null;
  }

  if (features[featureKey]) return null;

  const minPlan = (await fetchFeatureMinPlans())[featureKey];
  const planLabel = minPlan
    ? minPlan.charAt(0).toUpperCase() + minPlan.slice(1)
    : "a higher";
  return {
    error: `This feature is available on the ${planLabel} plan. Upgrade to continue.`,
  };
}

/**
 * Plan gate for a MUTATION keyed off a raw plan_permissions code (the codes in
 * integration_providers.plan_permission_key, e.g. `enabled_channels`) rather
 * than a PlanFeatures key. Same contract as {@link requirePlanFeature}: an
 * explicit org id, returns `{ error }` when the org's plan does not enable the
 * code, and fails OPEN (null) for an undefined code or an unreadable plan.
 */
export async function requirePlanPermission(
  orgId: string | null | undefined,
  code: string,
): Promise<{ error: string } | null> {
  if (!orgId || !isDbConfigured()) return null;

  try {
    const [org] = await getDb()
      .select({ orgPlanId: organizations.orgPlanId })
      .from(organizations)
      .where(eq(organizations.id, orgId))
      .limit(1);
    if (!org) return null;

    const gate = await fetchPlanPermissionGate(org.orgPlanId ?? "free", code);
    if (!gate || gate.enabled) return null;

    const planLabel = gate.minPlan
      ? titleCasePlan(gate.minPlan)
      : "a higher";
    return {
      error: `This channel is available on the ${planLabel} plan. Upgrade to connect it.`,
    };
  } catch {
    return null;
  }
}

/** Gate state of one plan_permissions boolean code for the current org. */
export type PermissionGate = {
  enabled: boolean;
  /** Title-cased lowest plan that enables the code, "" when none does. */
  minPlanLabel: string;
};

function titleCasePlan(value: string): string {
  return value ? value.charAt(0).toUpperCase() + value.slice(1) : value;
}

/**
 * Resolve plan_permissions codes directly for the current org's plan
 * (assignment value, falling back to the code's default_value). Used for
 * gates that live only in the database — integration_providers
 * .plan_permission_key values like `review_google_enabled` or
 * `enabled_channels`. A code counts as enabled when its resolved value is
 * 'true' (boolean codes) or 'all' (the enabled_channels text code).
 * minPlanLabel is derived from the assignments across the standard plan
 * tiers for upgrade copy.
 *
 * Codes missing from plan_permissions are omitted from the result (callers
 * treat them as ungated). Returns {} when the session/DB is unavailable —
 * callers degrade to ungated rather than locking paying customers out on a
 * transient failure.
 */
export async function fetchPermissionGates(
  codes: string[],
): Promise<Record<string, PermissionGate>> {
  const unique = [...new Set(codes.filter(Boolean))];
  if (unique.length === 0 || !isDbConfigured()) return {};

  const session = await getDashboardAuthSession();
  const orgId = session?.orgId;
  if (!orgId) return {};

  try {
    const db = getDb();
    const [org] = await db
      .select({ orgPlanId: organizations.orgPlanId })
      .from(organizations)
      .where(eq(organizations.id, orgId))
      .limit(1);
    const planId = org?.orgPlanId ?? "free";

    const [permissions, assignments] = await Promise.all([
      db
        .select({
          code: planPermissions.permissionCode,
          defaultValue: planPermissions.defaultValue,
        })
        .from(planPermissions)
        .where(
          and(
            inArray(planPermissions.permissionCode, unique),
            eq(planPermissions.isActive, true),
          ),
        ),
      db
        .select({
          planId: planPermissionsAssignment.planId,
          code: planPermissionsAssignment.permissionCode,
          limitValue: planPermissionsAssignment.limitValue,
        })
        .from(planPermissionsAssignment)
        .where(
          and(
            inArray(planPermissionsAssignment.permissionCode, unique),
            eq(planPermissionsAssignment.isActive, true),
          ),
        ),
    ]);

    const assigned = new Map<string, string>();
    for (const row of assignments) {
      assigned.set(`${row.planId}:${row.code}`, row.limitValue ?? "");
    }

    const gates: Record<string, PermissionGate> = {};
    // 'true' for boolean codes, 'all' for the enabled_channels text code.
    const isEnabledValue = (value: string): boolean =>
      value === "true" || value === "all";
    for (const perm of permissions) {
      const valueFor = (plan: string): string =>
        (assigned.get(`${plan}:${perm.code}`) ?? perm.defaultValue ?? "")
          .trim()
          .toLowerCase();
      const minPlan = PLAN_ORDER.find((plan) => isEnabledValue(valueFor(plan)));
      gates[perm.code] = {
        enabled: isEnabledValue(valueFor(planId)),
        minPlanLabel: minPlan ? titleCasePlan(minPlan) : "",
      };
    }
    return gates;
  } catch (error) {
    console.error("[plans] permission gate read failed, treating as ungated", error);
    return {};
  }
}

/**
 * Gate for the Review Inbox page, derived from the per-platform
 * `review_*_enabled` plan_permissions codes — deliberately NO global
 * `review_inbox` code exists, so the platform codes stay the single source
 * of truth. The page is available when the current plan enables ANY review
 * platform; the upgrade copy names the lowest plan that enables at least
 * one. Fails open (enabled) when the DB/session is unavailable, matching
 * {@link fetchPermissionGates}.
 */
export async function fetchReviewInboxGate(): Promise<PermissionGate> {
  const open: PermissionGate = { enabled: true, minPlanLabel: "" };
  if (!isDbConfigured()) return open;

  try {
    // `review\_%\_enabled` (escaped underscores) — matches review_google_enabled
    // etc., so platforms added to plan_permissions later are counted here
    // automatically.
    const rows = await getDb()
      .select({ code: planPermissions.permissionCode })
      .from(planPermissions)
      .where(
        and(
          like(planPermissions.permissionCode, "review\\_%\\_enabled"),
          eq(planPermissions.isActive, true),
        ),
      );
    const codes = rows.map((row) => row.code);
    if (codes.length === 0) return open;

    const gates = await fetchPermissionGates(codes);
    const resolved = codes
      .map((code) => gates[code])
      .filter((gate): gate is PermissionGate => gate !== undefined);
    if (resolved.length === 0) return open;

    const rankOf = (label: string): number => {
      const index = (PLAN_ORDER as readonly string[]).indexOf(
        label.toLowerCase(),
      );
      return index === -1 ? Number.POSITIVE_INFINITY : index;
    };
    const minPlanLabel =
      resolved
        .map((gate) => gate.minPlanLabel)
        .filter(Boolean)
        .sort((a, b) => rankOf(a) - rankOf(b))[0] ?? "";

    return {
      enabled: resolved.some((gate) => gate.enabled),
      minPlanLabel,
    };
  } catch (error) {
    console.error(
      "[plans] review inbox gate read failed, treating as ungated",
      error,
    );
    return open;
  }
}
