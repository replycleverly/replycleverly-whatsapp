import "server-only";

import { and, eq, inArray, sql } from "drizzle-orm";
import { revalidateTag, unstable_cache, updateTag } from "next/cache";
import { cache } from "react";

import { accountUsageTag } from "@/lib/cache/tags";
import { createAdminClient } from "@/lib/supabase/admin";
import { getCreditsUsedThisMonth } from "@/lib/ai/credits";
import { getDb } from "@/lib/db";
import { knowledgeDocuments } from "@/lib/db/schema";
import {
  fetchPlanLimits,
  UNRESOLVED_LIMITS,
  type ResolvedPlanLimits,
} from "@/lib/plans/limits";

export type AccountUsage = {
  creditsUsed: number;
  creditsTotal: number;
  /**
   * Booster (purchased credit-pack) credits currently available, surfaced
   * separately from the plan allowance. These are also included in
   * `creditsTotal`; they reset to 0 at each billing-cycle renewal.
   */
  purchasedCredits: number;
  storageUsedBytes: number;
  storageTotalMb: number;
  /** Maximum number of businesses (teams) on the plan. -1 = unlimited. */
  maxBusinesses: number;
  planId: string;
  /**
   * Whether the org's plan is a custom-pricing ("contact us") plan — i.e. an
   * Enterprise-tier plan. Enterprise plans use a per-tenant plan id (the
   * `pricing_plans.id` primary key is unique, so there can be only one plan
   * literally named "enterprise"), so callers must detect enterprise via this
   * flag rather than comparing the plan id to the string "enterprise".
   */
  isCustomPricing: boolean;
};

type OrgPlanRow = {
  org_plan_id: string | null;
  purchased_credits: number | null;
};

type PlanFlagRow = {
  is_custom_pricing: boolean | null;
};

type TeamIdRow = {
  id: string;
};

/**
 * Returns the pooled account-level usage for the given organization.
 *
 * Credits and storage are shared across all of the org's businesses (teams).
 * This never throws — on any error it returns zero usage alongside the plan
 * totals so the UI can still render the full balance.
 */
type TeamOrgRow = {
  org_id: string | null;
};

export type StorageQuotaCheck =
  | { ok: true }
  | { ok: false; error: string };

const STORAGE_LIMIT_MESSAGE =
  "Storage limit reached for your plan. Upgrade your plan or remove files to free up space.";

const MB_IN_BYTES = 1024 * 1024;

/**
 * Enforces the org's pooled storage quota for a pending upload.
 *
 * Given the team the upload belongs to, this resolves the team's org, reads the
 * org's pooled usage + plan limit, and decides whether adding `incomingBytes`
 * would exceed the plan's `storageMb`. Unlimited plans (`storageMb === -1`) are
 * always allowed. On any internal/DB error it fails OPEN (returns ok) so a
 * transient outage never blocks legitimate uploads — the metering is still the
 * source of truth for the UI.
 */
export async function checkStorageQuotaForTeam(
  teamId: string,
  incomingBytes: number,
): Promise<StorageQuotaCheck> {
  try {
    const admin = createAdminClient();

    const { data: team } = await admin
      .from("teams")
      .select("org_id")
      .eq("id", teamId)
      .maybeSingle<TeamOrgRow>();

    const orgId = team?.org_id;
    if (!orgId) {
      // Can't resolve the org — fail open rather than block the upload.
      return { ok: true };
    }

    // Deliberately the UNCACHED read: this is quota ENFORCEMENT, and a stale
    // storage total would let a burst of uploads inside the cache window each
    // see the same pre-upload usage and collectively exceed the plan limit.
    const usage = await computeAccountUsage(orgId);

    // Unlimited plans skip the check entirely.
    if (usage.storageTotalMb === -1) {
      return { ok: true };
    }

    const limitBytes = usage.storageTotalMb * MB_IN_BYTES;
    const projected =
      usage.storageUsedBytes + (incomingBytes > 0 ? incomingBytes : 0);

    if (projected > limitBytes) {
      return { ok: false, error: STORAGE_LIMIT_MESSAGE };
    }

    return { ok: true };
  } catch {
    // Defensive: never block an upload on a metering error.
    return { ok: true };
  }
}

/**
 * The real work: resolve plan, purchased credits, pooled storage and credits
 * consumed. Six-ish round trips, so callers should prefer `getAccountUsage`
 * unless they specifically need an uncached read (quota enforcement does).
 */
async function computeAccountUsage(orgId: string): Promise<AccountUsage> {
  // Totals come from plan_permissions via fetchPlanLimits, so limit changes are
  // managed in the database. Until the plan resolves (and if it never does) the
  // limits are the unresolved/fail-open ones — nothing about a plan is
  // hard-coded here.
  let planId = "free";
  let limits: ResolvedPlanLimits = UNRESOLVED_LIMITS;
  let isCustomPricing = false;

  try {
    const admin = createAdminClient();

    // 1. Resolve the org's plan and any purchased credit-pack credits.
    const { data: org } = await admin
      .from("organizations")
      .select("org_plan_id, purchased_credits")
      .eq("id", orgId)
      .maybeSingle<OrgPlanRow>();

    planId = org?.org_plan_id ?? "free";
    limits = await fetchPlanLimits(planId);

    // Resolve the plan's custom-pricing flag — the single source of truth for
    // "is this an Enterprise-tier plan", since Enterprise plans use per-tenant
    // plan ids and can't be detected by comparing the id to "enterprise".
    const { data: plan } = await admin
      .from("pricing_plans")
      .select("is_custom_pricing")
      .eq("id", planId)
      .maybeSingle<PlanFlagRow>();

    isCustomPricing = plan?.is_custom_pricing ?? false;

    // Effective credit allowance = plan credits + purchased credits. Unlimited
    // (-1) plans stay unlimited regardless of any purchased packs.
    const purchasedCredits = Math.max(0, Number(org?.purchased_credits ?? 0));
    const creditsTotal =
      limits.credits < 0 ? -1 : limits.credits + purchasedCredits;

    // 2. Collect every team (business) in this org.
    const { data: teams } = await admin
      .from("teams")
      .select("id")
      .eq("org_id", orgId);

    const teamIds = (teams ?? []).map((team: TeamIdRow) => team.id);

    if (teamIds.length === 0) {
      return {
        creditsUsed: 0,
        creditsTotal,
        purchasedCredits,
        storageUsedBytes: 0,
        storageTotalMb: limits.storageMb,
        maxBusinesses: limits.maxBusinesses,
        planId,
        isCustomPricing,
      };
    }

    // 3. Sum knowledge-base storage across all of the org's teams.
    //
    // Every physical R2 object (FILE *and* IMAGE uploads) gets exactly one row
    // in `knowledge_document_chunks` AND one mirror row in
    // `uploaded_knowledge_files`. Summing both tables would double-count each
    // object, so we sum ONLY `knowledge_document_chunks` — the unified store
    // that holds every upload type. It also carries `is_deleted`, so removed
    // uploads correctly stop counting toward the pooled quota.
    //
    // Single SQL aggregate over the top-level file_size_bytes column
    // (index-only via idx_knowledge_chunks_team_deleted_size) — this runs on
    // every dashboard page render, so no per-row jsonb shipping.
    const db = getDb();
    const [storageRow] = await db
      .select({
        total: sql<string>`COALESCE(SUM(${knowledgeDocuments.fileSizeBytes}), 0)`,
      })
      .from(knowledgeDocuments)
      .where(
        and(
          inArray(knowledgeDocuments.teamId, teamIds),
          eq(knowledgeDocuments.isDeleted, false),
        ),
      );

    const storageUsedBytes = Number(storageRow?.total ?? 0);

    // Credits consumed this billing month from the credit_usage ledger —
    // the same number hasCreditsRemaining enforces against, so the meter
    // always matches what the AI runtime will actually allow.
    const creditsUsed = await getCreditsUsedThisMonth(orgId);

    return {
      creditsUsed,
      creditsTotal,
      purchasedCredits,
      storageUsedBytes,
      storageTotalMb: limits.storageMb,
      maxBusinesses: limits.maxBusinesses,
      planId,
      isCustomPricing,
    };
  } catch {
    // Defensive: never throw — return zeros with whatever plan totals we have.
    return {
      creditsUsed: 0,
      creditsTotal: limits.credits,
      purchasedCredits: 0,
      storageUsedBytes: 0,
      storageTotalMb: limits.storageMb,
      maxBusinesses: limits.maxBusinesses,
      planId,
      isCustomPricing,
    };
  }
}

/**
 * Pooled account usage for the sidebar meter, the dashboard overview and the
 * billing page — the DISPLAY path.
 *
 * Two layers, because they solve different problems:
 *  - `unstable_cache` (60s) stops every page view from re-running six round
 *    trips. 60s is deliberately short: credits are spent by the widget worker,
 *    which has no way to revalidate this tag, so the TTL is the only thing
 *    that refreshes the meter after AI usage.
 *  - React `cache()` on top deduplicates within one render — the dashboard
 *    layout and the page beneath it both ask for usage on the same request.
 *
 * Dashboard-side writes that move these numbers (knowledge uploads/deletes,
 * plan changes, credit-pack purchases) should call
 * `revalidateAccountUsage(orgId)` so the meter updates immediately instead of
 * waiting out the TTL.
 *
 * NOT for enforcement — see `checkStorageQuotaForTeam`, which reads fresh.
 */
export const getAccountUsage = cache(async function getAccountUsage(
  orgId: string,
): Promise<AccountUsage> {
  const cached = unstable_cache(
    () => computeAccountUsage(orgId),
    ["account-usage", orgId],
    { revalidate: 60, tags: [accountUsageTag(orgId)] },
  );
  return cached();
});

/**
 * Drop the cached usage for an org so the next read recomputes it.
 *
 * Uses `updateTag` rather than `revalidateTag` — in Next 16 the latter needs an
 * explicit cache-life profile, while `updateTag` gives read-your-own-writes:
 * the very next read in the same action sees the new numbers. It must be
 * called from a Server Action, which is where every usage-moving mutation
 * lives.
 */
export function revalidateAccountUsage(orgId: string): void {
  updateTag(accountUsageTag(orgId));
}

/**
 * Same invalidation, for callers that are NOT Server Actions — the SkipCash
 * webhook is a Route Handler, and `updateTag` throws there by design
 * ("updateTag can only be called from within a Server Action"). `revalidateTag`
 * is the documented escape hatch; the explicit "max" profile is required in
 * Next 16, where the one-argument form is deprecated.
 *
 * No read-your-own-writes guarantee here — this only marks the tag stale so the
 * NEXT read recomputes. That is exactly what a webhook wants: it renders
 * nothing itself, it just needs the dashboard's next render to see the new plan.
 */
export function revalidateAccountUsageOutsideAction(orgId: string): void {
  revalidateTag(accountUsageTag(orgId), "max");
}

/**
 * Same, for callers that only hold a team id — knowledge mutations, which are
 * what move the storage number. Costs one small lookup, on a write path that
 * is orders of magnitude rarer than the reads it keeps correct. Silent no-op
 * if the org cannot be resolved: a stale meter for up to the TTL is never a
 * reason to fail a save.
 */
export async function revalidateAccountUsageForTeam(
  teamId: string,
): Promise<void> {
  try {
    const admin = createAdminClient();
    const { data: team } = await admin
      .from("teams")
      .select("org_id")
      .eq("id", teamId)
      .maybeSingle<TeamOrgRow>();

    if (team?.org_id) {
      revalidateAccountUsage(team.org_id);
    }
  } catch {
    // Ignored on purpose — see above.
  }
}
