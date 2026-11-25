import "server-only";

import { eq } from "drizzle-orm";

import { getDb } from "@/lib/db";
import { addonPricing } from "@/lib/db/schema";
import type { CreditPack } from "@/lib/billing/config";

/** Stable app-side keys for the addon_pricing catalog. */
export type AddonCode =
  | "credits_1k"
  | "credits_3k"
  | "credits_8k"
  | "extra_business"
  | "onboarding"
  | "whitelabel";

/** Maps a credit booster tier to its addon_pricing row key. */
export function addonCodeForCreditPack(pack: CreditPack): AddonCode {
  return `credits_${pack}`;
}

/** Returns the credits granted per period by a booster tier, from the DB. */
export async function creditsForPack(pack: CreditPack): Promise<number> {
  const db = getDb();
  const [row] = await db
    .select({ credits: addonPricing.credits })
    .from(addonPricing)
    .where(eq(addonPricing.addonCode, addonCodeForCreditPack(pack)))
    .limit(1);
  return row?.credits ?? 0;
}

export type AddonPriceDisplay = {
  /** Major units (USD), not cents. */
  amount: number;
  currency: string;
  interval: "month" | "year" | null;
  /** Credits granted per period, from the DB. Null for non-credit addons. */
  credits: number | null;
  /** Display label for the addon's purchase button, from the DB. */
  label: string;
};

/**
 * Prices for every active addon, keyed by addon code, straight from
 * `addon_pricing` — with SkipCash the DB IS the charged amount (see
 * lib/billing/skipcash-billing.ts, which charges addon_pricing.amount), so
 * the billing page can't drift from checkout. Addons with `is_active = false`
 * are omitted entirely, letting the DB toggle what's purchasable without a
 * code change.
 */
export async function getAddonPrices(): Promise<
  Partial<Record<AddonCode, AddonPriceDisplay>>
> {
  const db = getDb();
  const rows = await db
    .select({
      addonCode: addonPricing.addonCode,
      kind: addonPricing.kind,
      amount: addonPricing.amount,
      credits: addonPricing.credits,
      label: addonPricing.label,
    })
    .from(addonPricing)
    .where(eq(addonPricing.isActive, true));

  return Object.fromEntries(
    rows.map((row) => [
      row.addonCode as AddonCode,
      {
        amount: Number(row.amount),
        currency: "USD",
        interval: row.kind === "recurring" ? ("month" as const) : null,
        credits: row.credits,
        label: row.label,
      },
    ]),
  );
}
