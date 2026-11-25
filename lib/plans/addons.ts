import "server-only";

/**
 * Add-ons (credit boosters, extra business, whitelabel, onboarding) are only
 * purchasable by orgs on a paid plan. An org on "free" must upgrade first —
 * there's no meaningful "add-on" to a plan that doesn't exist yet.
 */
export function isOrgSubscribed(planId: string): boolean {
  return planId !== "free";
}

/** Shared error message for the free-plan block, used by every addon route. */
export const ADDON_REQUIRES_PAID_PLAN_ERROR =
  "Upgrade to a paid plan before purchasing add-ons.";
