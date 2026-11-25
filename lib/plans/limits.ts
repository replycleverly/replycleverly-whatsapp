import "server-only";

import { eq } from "drizzle-orm";
import { unstable_cache } from "next/cache";

import { PLAN_LIMITS_TAG } from "@/lib/cache/tags";
import { getDb, isDbConfigured } from "@/lib/db";
import { planPermissions, planPermissionsAssignment } from "@/lib/db/schema";
import {
  BASE_KNOWLEDGE_BASE,
  FEATURE_SOURCES,
  featuresWith,
  KNOWLEDGE_BASE_CODES,
  PLAN_ORDER,
  type FeatureKey,
  type FeatureMinPlans,
  type KnowledgeBaseEntitlements,
  type PlanChannel,
  type PlanFeatures,
  type PlanId,
} from "@/lib/plans/entitlements";

/**
 * Everything a plan includes is resolved DATA-DRIVEN from the plan_permissions
 * tables (a plan's assignment value, falling back to the code's
 * default_value). There is no static copy of any plan's values in code.
 *
 * Two failure modes, kept deliberately distinct:
 *  - The database is unconfigured or cannot be read (a transient outage): every
 *    resolver FAILS OPEN — features on, limits unlimited. A read failure says
 *    nothing about the customer's plan, and an outage must never lock paying
 *    customers out of what they bought. The failure is logged and never cached.
 *  - The database answered but a code is missing or malformed for the plan: that
 *    is a configuration gap, so it FAILS CLOSED — the feature is off and a
 *    numeric limit is 0. A bad config can never open a gate wider than intended.
 */
export type ResolvedPlanLimits = {
  /** Pooled AI credits included with the plan per month. -1 = unlimited. */
  credits: number;
  /** Pooled knowledge-base storage in megabytes. -1 = unlimited. */
  storageMb: number;
  /** Maximum number of businesses (teams). -1 = unlimited. */
  maxBusinesses: number;
  /** Supported channels for the plan ("website" or "all"). */
  channels: PlanChannel[];
};

/** Limits when the plan cannot be read at all (see the fail-open note above). */
export const UNRESOLVED_LIMITS: ResolvedPlanLimits = {
  credits: -1,
  storageMb: -1,
  maxBusinesses: -1,
  channels: ["all"],
};

/** ResolvedPlanLimits field → the plan_permissions code that drives it. */
const NUMERIC_LIMIT_CODES = {
  credits: "ai_credits_per_month",
  storageMb: "knowledge_base_storage_mb",
  maxBusinesses: "max_businesses_allowed",
} as const;

const CHANNELS_CODE = "enabled_channels";

type PlanPermissionTable = {
  defaults: Array<{ code: string; defaultValue: string | null }>;
  assignments: Array<{
    planId: string;
    code: string;
    limitValue: string | null;
  }>;
};

/**
 * The whole plan-permission table (every active code, every active
 * assignment), cached across requests.
 *
 * Plan entitlements are global reference data — they change only when a
 * platform admin edits plan configuration — but they were being read on every
 * dashboard render (the sidebar's usage meter resolves them through
 * getAccountUsage). One shared cache entry serves every tenant on every plan,
 * and also lets "which is the lowest plan with this feature" be answered
 * without another query.
 *
 * Deliberately caches the ROWS, not a Map: `unstable_cache` round-trips its
 * result through JSON, and a Map would deserialise as `{}`. It also sits INSIDE
 * the callers' try/catch rather than wrapping them, so a transient DB failure
 * is never cached for an hour.
 */
const readPlanPermissionTable = unstable_cache(
  async (): Promise<PlanPermissionTable> => {
    const db = getDb();
    const [defaults, assignments] = await Promise.all([
      db
        .select({
          code: planPermissions.permissionCode,
          defaultValue: planPermissions.defaultValue,
        })
        .from(planPermissions)
        .where(eq(planPermissions.isActive, true)),
      db
        .select({
          planId: planPermissionsAssignment.planId,
          code: planPermissionsAssignment.permissionCode,
          limitValue: planPermissionsAssignment.limitValue,
        })
        .from(planPermissionsAssignment)
        .where(eq(planPermissionsAssignment.isActive, true)),
    ]);
    return { defaults, assignments };
  },
  ["plan-permission-table"],
  { revalidate: 3600, tags: [PLAN_LIMITS_TAG] },
);

/**
 * One plan's resolved value for every active code (assignment value falling
 * back to the code's default_value). Codes missing from plan_permissions are
 * absent from the map.
 */
function valuesForPlan(
  table: PlanPermissionTable,
  planId: string,
): Map<string, string> {
  const assigned = new Map<string, string | null>();
  for (const row of table.assignments) {
    if (row.planId === planId) assigned.set(row.code, row.limitValue);
  }
  const values = new Map<string, string>();
  for (const row of table.defaults) {
    values.set(
      row.code,
      (assigned.get(row.code) ?? row.defaultValue ?? "").trim(),
    );
  }
  return values;
}

/** Features a plan's resolved code values switch on; absent codes are off. */
function featuresFromValues(values: Map<string, string>): PlanFeatures {
  const features = featuresWith(false);
  for (const key of Object.keys(FEATURE_SOURCES) as FeatureKey[]) {
    const source = FEATURE_SOURCES[key];
    if ("always" in source) {
      features[key] = true;
      continue;
    }
    features[key] = values.get(source.code)?.toLowerCase() === source.on;
  }
  return features;
}

/**
 * Resolves a plan's limits from plan_permissions + plan_permissions_assignment.
 * Non-negative integers and -1 (unlimited) are accepted; a missing or
 * malformed value resolves to 0 (closed). Unreadable DB → {@link
 * UNRESOLVED_LIMITS}. Never throws.
 */
export async function fetchPlanLimits(
  planId: string,
): Promise<ResolvedPlanLimits> {
  if (!isDbConfigured()) return UNRESOLVED_LIMITS;

  try {
    const values = valuesForPlan(await readPlanPermissionTable(), planId);

    const numberFor = (code: string): number => {
      const parsed = Number(values.get(code));
      return Number.isInteger(parsed) && (parsed >= 0 || parsed === -1)
        ? parsed
        : 0;
    };

    return {
      credits: numberFor(NUMERIC_LIMIT_CODES.credits),
      storageMb: numberFor(NUMERIC_LIMIT_CODES.storageMb),
      maxBusinesses: numberFor(NUMERIC_LIMIT_CODES.maxBusinesses),
      channels: values.get(CHANNELS_CODE)?.toLowerCase() === "all"
        ? ["all"]
        : ["website"],
    };
  } catch (error) {
    console.error("[plans] plan limit read failed, failing open", error);
    return UNRESOLVED_LIMITS;
  }
}

/**
 * Gate state of ONE plan_permissions code for a plan: enabled when its resolved
 * value is 'true' (boolean codes) or 'all' (the `enabled_channels` text code),
 * plus the lowest standard tier that enables it, for upgrade copy.
 *
 * Returns null when the code is not defined (callers treat it as ungated) or
 * the database cannot be read (fails open, like every plan read). Never throws.
 */
export async function fetchPlanPermissionGate(
  planId: string,
  code: string,
): Promise<{ enabled: boolean; minPlan: PlanId | null } | null> {
  if (!isDbConfigured()) return null;

  try {
    const table = await readPlanPermissionTable();
    if (!table.defaults.some((row) => row.code === code)) return null;
    const isOn = (plan: string): boolean => {
      const value = valuesForPlan(table, plan).get(code)?.toLowerCase();
      return value === "true" || value === "all";
    };
    return {
      enabled: isOn(planId),
      minPlan: PLAN_ORDER.find((plan) => isOn(plan)) ?? null,
    };
  } catch (error) {
    console.error("[plans] permission gate read failed, failing open", error);
    return null;
  }
}

/**
 * The plan's feature matrix, resolved from plan_permissions. Unreadable DB →
 * every feature on (fail open). Never throws.
 */
export async function fetchPlanFeaturesFromDb(
  planId: string,
): Promise<PlanFeatures> {
  if (!isDbConfigured()) return featuresWith(true);

  try {
    return featuresFromValues(
      valuesForPlan(await readPlanPermissionTable(), planId),
    );
  } catch (error) {
    console.error("[plans] feature read failed, failing open", error);
    return featuresWith(true);
  }
}

/**
 * The lowest standard plan tier that includes each feature, for upgrade copy
 * ("Available on the Growth plan"). `null` = no tier includes it. Unreadable DB
 * → {} (callers fall back to generic "a higher plan" wording). Never throws.
 */
export async function fetchFeatureMinPlans(): Promise<FeatureMinPlans> {
  if (!isDbConfigured()) return {};

  try {
    const table = await readPlanPermissionTable();
    const out: FeatureMinPlans = {};
    for (const key of Object.keys(FEATURE_SOURCES) as FeatureKey[]) {
      out[key] = null;
    }
    for (const planId of PLAN_ORDER) {
      const features = featuresFromValues(valuesForPlan(table, planId));
      for (const key of Object.keys(out) as FeatureKey[]) {
        if (out[key] === null && features[key]) out[key] = planId;
      }
    }
    return out;
  } catch (error) {
    console.error("[plans] min-plan read failed", error);
    return {};
  }
}

/**
 * Resolves the plan's knowledge-base tab entitlements from plan_permissions.
 * The always-on tabs (text/files/links/faqs) have no code; a missing gated code
 * is off. Unreadable DB → every tab on (fail open). Never throws.
 */
export async function fetchPlanKnowledgeBase(
  planId: string,
): Promise<KnowledgeBaseEntitlements> {
  const allOn = (): KnowledgeBaseEntitlements => ({
    ...BASE_KNOWLEDGE_BASE,
    aiAssist: true,
    cta: true,
    image: true,
    upsell: true,
  });
  if (!isDbConfigured()) return allOn();

  try {
    const values = valuesForPlan(await readPlanPermissionTable(), planId);
    const entitlements = { ...BASE_KNOWLEDGE_BASE };
    for (const [key, code] of Object.entries(KNOWLEDGE_BASE_CODES) as Array<
      [keyof typeof KNOWLEDGE_BASE_CODES, string]
    >) {
      entitlements[key] = values.get(code)?.toLowerCase() === "true";
    }
    return entitlements;
  } catch (error) {
    console.error("[plans] knowledge-base read failed, failing open", error);
    return allOn();
  }
}
