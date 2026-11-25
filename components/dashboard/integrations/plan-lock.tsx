import { ArrowUp } from "lucide-react";
import Link from "next/link";

import { Badge } from "@/components/ui/badge";
import type { FeatureKey, PlanAccess } from "@/lib/plans/entitlements";

/** Where every upgrade CTA sends the user — the in-app plans section. */
export const UPGRADE_HREF = "/dashboard/settings/billing";

/**
 * Resolves whether a channel/provider card is locked for the current plan and
 * the human-readable label of the minimum plan that unlocks it.
 *
 * `featureKey` is the PlanFeatures entitlement gating the card. When the plan
 * already includes it, the card is not locked. Otherwise the minimum plan comes
 * from `plan.minPlans` (derived from the database) and is Title-cased for
 * upgrade copy.
 */
export type PlanLock = {
  locked: boolean;
  /** Title-cased minimum plan name, e.g. "Starter". Empty when always allowed. */
  minPlanLabel: string;
};

function titleCase(value: string): string {
  if (!value) return value;
  return value.charAt(0).toUpperCase() + value.slice(1);
}

export function resolvePlanLock(
  plan: PlanAccess,
  featureKey: FeatureKey,
): PlanLock {
  if (plan.features[featureKey]) {
    return { locked: false, minPlanLabel: "" };
  }
  const minPlan = plan.minPlans[featureKey];
  return {
    locked: true,
    minPlanLabel: minPlan ? titleCase(minPlan) : "a higher",
  };
}

/**
 * Badge shown in a card's badge slot when the plan excludes it. Reads
 * "Upgrade" (not "Locked") — the feature exists, the plan just doesn't
 * include it yet.
 */
export function UpgradeBadge() {
  return (
    <Badge
      variant="outline"
      className="flex items-center gap-1 rounded-[8px] border-[var(--accent)]/30 bg-[var(--accent-soft,transparent)] font-medium text-[var(--accent)]"
    >
      <ArrowUp className="size-3" aria-hidden />
      Upgrade
    </Badge>
  );
}

/** Upgrade hint shown under a gated card, linking to the in-app plans. */
export function UpgradeNote({ minPlanLabel }: { minPlanLabel: string }) {
  return (
    <p className="text-xs text-muted-foreground">
      Available on the {minPlanLabel} plan.{" "}
      <Link
        href={UPGRADE_HREF}
        className="font-medium text-[var(--accent)] underline-offset-2 hover:underline"
      >
        Upgrade
      </Link>
    </p>
  );
}

/** Inline "not included in your plan" panel that replaces a gated form. */
export function UpgradeNotice({
  title,
  body,
  minPlanLabel,
}: {
  title: string;
  body: string;
  minPlanLabel: string;
}) {
  return (
    <div className="rounded-lg border border-border bg-muted/40 p-4">
      <p className="mb-1 text-sm font-medium">{title}</p>
      <p className="mb-2 text-sm text-muted-foreground">{body}</p>
      <UpgradeNote minPlanLabel={minPlanLabel} />
    </div>
  );
}
