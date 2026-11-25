/**
 * Checkout config for self-serve subscription plans and add-ons.
 *
 * No pricing (amounts) is defined here — plans are read from `plan_pricing`
 * and add-ons from `addon_pricing` (see lib/billing/addon-pricing.ts), which
 * are the amounts SkipCash actually charges (lib/billing/skipcash-billing.ts).
 * Nor is the list of purchasable plans: WHICH plans an org may check out is
 * decided from the database by lib/billing/plan-eligibility.ts (public plans,
 * or a plan staff offered to that org). This file only holds the interval /
 * credit-pack type guards.
 */

/** Currency used for every self-serve charge. Intentionally fixed to USD. */
export const CURRENCY = "usd" as const;

/** A plan id (pricing_plans.id) being checked out — standard or custom. */
export type CheckoutPlan = string;

/** Billing interval for a subscription checkout. */
export type CheckoutInterval = "monthly" | "yearly";

/** Yearly interval: months of service granted per (12-month-priced) charge. */
export const YEARLY_SERVICE_MONTHS = 14;

/** Type guard: is `value` a supported billing interval? */
export function isCheckoutInterval(value: string): value is CheckoutInterval {
  return value === "monthly" || value === "yearly";
}

/* ── Add-ons ───────────────────────────────────────────────────────────────
 * Credit boosters (recurring), additional business (recurring), onboarding
 * (one-time), and whitelabel (recurring) are all priced via addon_pricing
 * (see lib/billing/addon-pricing.ts). This file only keeps the credit-pack
 * tier type guard — how many credits each tier grants lives in
 * addon_pricing.credits (see creditsForPack in lib/billing/addon-pricing.ts).
 */

/** A purchasable AI credit booster tier. */
export type CreditPack = "1k" | "3k" | "8k";

/** Type guard: is `value` a known credit booster tier? */
export function isCreditPack(value: string): value is CreditPack {
  return value === "1k" || value === "3k" || value === "8k";
}
