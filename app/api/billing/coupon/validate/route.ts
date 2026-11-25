import { NextResponse } from "next/server";

import { resolveActiveContext } from "@/lib/dashboard/active-team";
import { hasPermissionSlug } from "@/lib/access/route-guard";
import { isDbConfigured } from "@/lib/db";
import type { SubscriptionKind } from "@/lib/db/schema";
import {
  COUPON_PLANS_ONLY_ERROR,
  computeCouponDiscount,
  couponDiscountLabel,
  validateCouponForPurchase,
} from "@/lib/billing/coupons";
import { planPriceFor } from "@/lib/billing/skipcash-billing";
import { computeFirstChargeProration, toMoney } from "@/lib/billing/proration";
import { isCheckoutInterval } from "@/lib/billing/config";
import {
  canCheckoutPlan,
  isPublicSelfServePlan,
} from "@/lib/billing/plan-eligibility";
import { checkRcApiKey } from "@/lib/auth/rc-api-key";

/** What the customer is about to buy, for scope checks + discount preview. */
type PurchaseInput = {
  type?: string;
  plan?: string;
  interval?: string;
  pack?: string;
};

type ValidateRequest = {
  code?: string;
  /** Omit to run code-level checks only (no scope/amount preview). */
  purchase?: PurchaseInput;
};

/**
 * Validates a coupon code, optionally previewing the discount against a
 * specific purchase. Coupons apply to the FIRST payment only — the preview
 * amounts mirror exactly what checkout would charge (the prorated first charge
 * for mid-month monthly signups). Coupons are plan-only: any add-on purchase is
 * rejected. Business-rule rejections return HTTP 200 `{ valid: false, error }`
 * so the UI shows them inline.
 *
 * Two callers, told apart by the `x-rc-api-key` header:
 *   - a signed-in dashboard user (no header): validated for THEIR org, with the
 *     settings permission, and any plan they may check out;
 *   - a trusted server (header = RC_API_KEY, e.g. the marketing website asking
 *     before sign-up): no session, no org. Only PUBLIC plans can be previewed
 *     (a plan offered privately to one org must not leak its price), and the
 *     per-customer limit is left to checkout, which re-validates with the real
 *     org. A wrong key never falls back to a session.
 */
export async function POST(req: Request): Promise<Response> {
  const apiKey = checkRcApiKey(req);
  if (apiKey === "unconfigured") {
    return NextResponse.json(
      { error: "RC_API_KEY is not configured." },
      { status: 503 },
    );
  }
  if (apiKey === "invalid") {
    return NextResponse.json({ error: "Invalid API key." }, { status: 401 });
  }
  const trustedServer = apiKey === "valid";

  let orgId: string | null = null;
  if (!trustedServer) {
    const ctx = await resolveActiveContext();
    if (!ctx) {
      return NextResponse.json({ error: "Not authenticated." }, { status: 401 });
    }
    if (!(await hasPermissionSlug("settings.manage"))) {
      return NextResponse.json(
        { error: "You do not have permission to perform this action." },
        { status: 403 },
      );
    }
    if (!ctx.orgId) {
      return NextResponse.json(
        { error: "No organization is selected." },
        { status: 400 },
      );
    }
    orgId = ctx.orgId;
  }
  if (!isDbConfigured()) {
    return NextResponse.json({ error: "Service unavailable." }, { status: 503 });
  }

  let body: ValidateRequest;
  try {
    body = (await req.json()) as ValidateRequest;
  } catch {
    return NextResponse.json({ error: "Invalid request body." }, { status: 400 });
  }

  const code = (body.code ?? "").trim();
  if (!code) {
    return NextResponse.json({ valid: false, error: "Enter a coupon code." });
  }

  // Resolve the purchase into (kind, planId, first-charge amount) the same way
  // checkout does, so the preview never diverges from the real charge.
  let target: { kind: SubscriptionKind; planId?: string | null } | null = null;
  let chargeBefore: number | null = null;
  const purchase = body.purchase;
  if (purchase?.type) {
    switch (purchase.type) {
      case "plan": {
        const plan = (purchase.plan ?? "").trim();
        const interval = (purchase.interval ?? "monthly").trim();
        const eligible =
          !!plan &&
          isCheckoutInterval(interval) &&
          (orgId
            ? await canCheckoutPlan({ orgId, planId: plan, interval })
            : await isPublicSelfServePlan(plan));
        if (!eligible || !isCheckoutInterval(interval)) {
          return NextResponse.json({ valid: false, error: "Invalid plan." });
        }
        const price = await planPriceFor(plan, interval);
        if (price === null) {
          return NextResponse.json({
            valid: false,
            error: "This plan isn't available for checkout yet.",
          });
        }
        target = { kind: "plan", planId: plan };
        chargeBefore =
          interval === "monthly"
            ? Number(computeFirstChargeProration(price).amount)
            : price;
        break;
      }
      case "credits":
      case "extra_business":
      case "onboarding":
      case "whitelabel":
        // Coupons are for choosing a plan; add-ons always bill the catalog price.
        return NextResponse.json({
          valid: false,
          error: COUPON_PLANS_ONLY_ERROR,
        });
      default:
        return NextResponse.json({ valid: false, error: "Invalid purchase." });
    }
  }

  const validation = await validateCouponForPurchase({ code, orgId, target });
  if (!validation.ok) {
    return NextResponse.json({ valid: false, error: validation.error });
  }

  const label = couponDiscountLabel(validation.coupon);
  // The terms themselves, so a caller that shows its own price (the website's
  // cart) can work out the discount on the plan price it displays.
  const terms = {
    discountType: validation.coupon.discountType,
    discountValue: Number(validation.coupon.discountValue),
  };
  if (chargeBefore === null) {
    return NextResponse.json({
      valid: true,
      code: validation.coupon.code,
      discountLabel: label,
      ...terms,
    });
  }

  const discount = computeCouponDiscount(chargeBefore, validation.coupon);
  return NextResponse.json({
    valid: true,
    code: validation.coupon.code,
    discountLabel: label,
    ...terms,
    discount: toMoney(discount),
    chargeBefore: toMoney(chargeBefore),
    chargeAfter: toMoney(chargeBefore - discount),
  });
}
