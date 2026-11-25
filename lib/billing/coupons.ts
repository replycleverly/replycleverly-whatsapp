import "server-only";

import { and, eq, sql } from "drizzle-orm";

import { getDb, type DbClient, type DbTransaction } from "@/lib/db";
import {
  coupons,
  couponRedemptions,
  type Coupon,
  type CouponScope,
} from "@/lib/db/platform-schema";
import type { SubscriptionKind } from "@/lib/db/schema";

/**
 * Coupon application for SkipCash checkout. Coupons discount the FIRST payment
 * of a purchase only — renewals always charge the full catalog price (the
 * billing cron re-prices from plan_pricing/addon_pricing and never sees the
 * coupon). Coupons are created in the separate admin app; this module validates a
 * code against a purchase, computes the discount, and records the redemption
 * when the discounted payment is confirmed.
 */

/** The first charge never goes below this (USD) — SkipCash rejects zero-amount
    payments, and the hosted page must still tokenize the card for renewals. */
export const MIN_FIRST_CHARGE_USD = 1;

/** What a coupon is being applied to, for scope checks. */
export type CouponPurchaseTarget = {
  kind: SubscriptionKind;
  /** Plan id when kind = "plan". */
  planId?: string | null;
};

/**
 * Coupons are for choosing a plan at checkout. Add-ons (boosters, extra
 * businesses, whitelabel, one-time setup) and plan changes never take one, so
 * every entry point that could accept a code refuses with this message.
 */
export const COUPON_PLANS_ONLY_ERROR =
  "Coupons can only be used when subscribing to a plan.";

/** True when a request body carries a coupon code (anything non-blank). */
export function hasCouponCode(value: unknown): boolean {
  return typeof value === "string" && value.trim().length > 0;
}

export type CouponValidation =
  | { ok: true; coupon: Coupon }
  | { ok: false; error: string };

/** Does `scope` cover a purchase of `target`? */
function scopeCovers(
  scope: CouponScope,
  couponPlanId: string | null,
  target: CouponPurchaseTarget,
): boolean {
  switch (scope) {
    case "ALL":
      return target.kind !== "card_update";
    case "PLAN":
      return (
        target.kind === "plan" &&
        !!couponPlanId &&
        couponPlanId === (target.planId ?? null)
      );
    case "BOOSTERS":
      return target.kind === "credit_booster";
    case "ADDONS":
      return (
        target.kind === "credit_booster" ||
        target.kind === "extra_business" ||
        target.kind === "whitelabel" ||
        target.kind === "onboarding"
      );
    case "ONBOARDING":
      return target.kind === "onboarding";
  }
}

/**
 * Validate a coupon code for an org, optionally against a specific purchase.
 * Without `target`, only code-level checks run (exists, active, date window,
 * redemption limits) — used for the early UI check before the customer has
 * picked what to buy; the scope check then happens at checkout.
 *
 * `orgId` is omitted for a visitor who has no organisation yet (the marketing
 * website asking before sign-up). The per-customer limit can't be evaluated
 * without one, so it is skipped here; checkout always re-validates with the real
 * org, which is where it is enforced.
 */
export async function validateCouponForPurchase(params: {
  code: string;
  orgId?: string | null;
  target?: CouponPurchaseTarget | null;
}): Promise<CouponValidation> {
  const code = params.code.trim().toUpperCase().replace(/\s+/g, "");
  if (!code) return { ok: false, error: "Enter a coupon code." };

  const db = getDb();
  const [coupon] = await db
    .select()
    .from(coupons)
    .where(eq(coupons.code, code))
    .limit(1);

  if (!coupon || !coupon.isActive) {
    return { ok: false, error: "This coupon code isn't valid." };
  }
  const now = new Date();
  if (coupon.startsAt && coupon.startsAt > now) {
    return { ok: false, error: "This coupon isn't active yet." };
  }
  if (coupon.expiresAt && coupon.expiresAt <= now) {
    return { ok: false, error: "This coupon has expired." };
  }
  if (
    coupon.maxRedemptions !== null &&
    coupon.redemptionCount >= coupon.maxRedemptions
  ) {
    return { ok: false, error: "This coupon has been fully redeemed." };
  }

  if (params.orgId) {
    const [used] = await db
      .select({ count: sql<number>`count(*)::int` })
      .from(couponRedemptions)
      .where(
        and(
          eq(couponRedemptions.couponId, coupon.id),
          eq(couponRedemptions.orgId, params.orgId),
        ),
      );
    if ((used?.count ?? 0) >= coupon.perCustomerLimit) {
      return { ok: false, error: "You've already used this coupon." };
    }
  }

  if (params.target && params.target.kind !== "plan") {
    return { ok: false, error: COUPON_PLANS_ONLY_ERROR };
  }
  if (params.target && !scopeCovers(coupon.scope, coupon.planId, params.target)) {
    return {
      ok: false,
      error: "This coupon doesn't apply to this purchase.",
    };
  }

  return { ok: true, coupon };
}

/**
 * USD discount a coupon takes off `amount`, as a 2dp number. Clamped so the
 * charge never drops below {@link MIN_FIRST_CHARGE_USD} (a 100% coupon still
 * charges $1 — the payment tokenizes the card for renewals).
 */
export function computeCouponDiscount(amount: number, coupon: Coupon): number {
  const value = Number(coupon.discountValue);
  if (!Number.isFinite(value) || value <= 0 || amount <= MIN_FIRST_CHARGE_USD) {
    return 0;
  }
  const raw =
    coupon.discountType === "PERCENT" ? (amount * value) / 100 : value;
  const clamped = Math.min(raw, amount - MIN_FIRST_CHARGE_USD);
  return Math.max(0, Math.round(clamped * 100) / 100);
}

/** Human-readable coupon terms for receipts, e.g. "20% off" or "$10.00 off". */
export function couponDiscountLabel(coupon: Coupon): string {
  const value = Number(coupon.discountValue);
  if (coupon.discountType === "PERCENT") {
    const pct = Number.isInteger(value) ? String(value) : value.toFixed(2);
    return `${pct}% off`;
  }
  return `$${value.toFixed(2)} off`;
}

/**
 * Record a confirmed redemption: one coupon_redemptions row plus the
 * denormalized coupons.redemption_count bump. Callers run this inside the same
 * transaction as the invoice insert that gates payment side effects, so a
 * re-delivered webhook never double-records.
 */
export async function recordCouponRedemption(
  db: DbClient | DbTransaction,
  params: {
    couponId: string;
    orgId: string;
    customerEmail?: string | null;
    /** USD amount the coupon took off this charge. */
    amountDiscounted: string;
    /** USD net revenue of the charge the coupon was used on. */
    revenueGenerated: string;
  },
): Promise<void> {
  await db.insert(couponRedemptions).values({
    couponId: params.couponId,
    orgId: params.orgId,
    customerEmail: params.customerEmail ?? null,
    amountDiscounted: params.amountDiscounted,
    revenueGenerated: params.revenueGenerated,
    currency: "USD",
  });
  await db
    .update(coupons)
    .set({
      redemptionCount: sql`${coupons.redemptionCount} + 1`,
      updatedAt: new Date(),
    })
    .where(eq(coupons.id, params.couponId));
}
