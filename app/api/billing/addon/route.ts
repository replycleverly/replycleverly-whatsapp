import { NextResponse } from "next/server";
import { eq } from "drizzle-orm";

import { resolveActiveContext } from "@/lib/dashboard/active-team";
import { hasPermissionSlug } from "@/lib/access/route-guard";
import { getDb, isDbConfigured } from "@/lib/db";
import { organizations } from "@/lib/db/schema";
import { hasSkipCash } from "@/lib/skipcash/config";
import { startAddonCheckout } from "@/lib/billing/skipcash-billing";
import { COUPON_PLANS_ONLY_ERROR, hasCouponCode } from "@/lib/billing/coupons";
import { addonCodeForCreditPack } from "@/lib/billing/addon-pricing";
import { logAudit } from "@/lib/audit/log";
import { isCreditPack, type CreditPack } from "@/lib/billing/config";
import { ADDON_REQUIRES_PAID_PLAN_ERROR, isOrgSubscribed } from "@/lib/plans/addons";

type AddonType = "credits" | "extra_business" | "onboarding";

type AddonRequest = {
  type?: string;
  pack?: string;
  /** extra_business only: how many to buy in one checkout (1–10, default 1). */
  quantity?: number;
  /** Never accepted: add-ons take no coupon. Typed only so it can be refused. */
  couponCode?: unknown;
};

const MAX_EXTRA_BUSINESS_QUANTITY = 10;

function isAddonType(value: string): value is AddonType {
  return (
    value === "credits" ||
    value === "extra_business" ||
    value === "onboarding"
  );
}

/**
 * Starts a SkipCash hosted payment for an add-on purchase.
 *
 * Authenticated (org-scoped). Body: `{ type, pack? }` where `type` is one of
 * `credits` | `extra_business` | `onboarding` and `pack` (for credits) is one
 * of `1k` | `3k` | `8k`. Amounts come from `addon_pricing` (see
 * lib/billing/skipcash-billing.ts) — no gateway-side catalog.
 *
 * Credit boosters and extra businesses are monthly-anniversary subscriptions
 * renewed by the billing cron via MIT; onboarding is one-time. Each renewal
 * of a booster re-grants that tier's credits. Starting a new booster while
 * one is already active is rejected — cancel the current one first (see
 * app/api/billing/addon/cancel) before switching tiers.
 */
export async function POST(req: Request): Promise<Response> {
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
  if (!isDbConfigured()) {
    return NextResponse.json(
      { error: "Service unavailable." },
      { status: 503 },
    );
  }

  let body: AddonRequest;
  try {
    body = (await req.json()) as AddonRequest;
  } catch {
    return NextResponse.json(
      { error: "Invalid request body." },
      { status: 400 },
    );
  }

  const type = (body.type ?? "").trim();
  if (!isAddonType(type)) {
    return NextResponse.json(
      { error: "Choose a valid add-on." },
      { status: 400 },
    );
  }

  let quantity = 1;
  if (type === "extra_business" && body.quantity !== undefined) {
    if (
      !Number.isInteger(body.quantity) ||
      body.quantity < 1 ||
      body.quantity > MAX_EXTRA_BUSINESS_QUANTITY
    ) {
      return NextResponse.json(
        {
          error: `Choose a quantity between 1 and ${MAX_EXTRA_BUSINESS_QUANTITY}.`,
        },
        { status: 400 },
      );
    }
    quantity = body.quantity;
  }

  let pack: CreditPack | null = null;
  if (type === "credits") {
    const rawPack = (body.pack ?? "").trim();
    if (!isCreditPack(rawPack)) {
      return NextResponse.json(
        { error: "Choose a valid credit booster tier (1k, 3k, or 8k)." },
        { status: 400 },
      );
    }
    pack = rawPack;
  }

  if (!hasSkipCash()) {
    return NextResponse.json({
      error: "Billing is not configured yet. Please contact support.",
    });
  }

  const orgId = ctx.orgId;
  const db = getDb();

  try {
    const [org] = await db
      .select({
        id: organizations.id,
        boosterTier: organizations.boosterTier,
        orgPlanId: organizations.orgPlanId,
      })
      .from(organizations)
      .where(eq(organizations.id, orgId))
      .limit(1);

    if (!org) {
      return NextResponse.json(
        { error: "Organization not found." },
        { status: 404 },
      );
    }

    if (!isOrgSubscribed(org.orgPlanId)) {
      return NextResponse.json({ error: ADDON_REQUIRES_PAID_PLAN_ERROR });
    }

    if (type === "credits" && org.boosterTier) {
      return NextResponse.json({
        error: `You already have the ${org.boosterTier.toUpperCase()} booster active. Cancel it before switching tiers.`,
      });
    }

    // Coupons are plan-checkout only; refuse rather than silently ignore a
    // code, so a direct API call learns why it wasn't applied.
    if (hasCouponCode(body.couponCode)) {
      return NextResponse.json({ error: COUPON_PLANS_ONLY_ERROR });
    }
    const result =
      type === "credits" && pack
        ? await startAddonCheckout({
            orgId,
            kind: "credit_booster",
            addonCode: addonCodeForCreditPack(pack),
            tier: pack,
          })
        : type === "extra_business"
          ? await startAddonCheckout({
              orgId,
              kind: "extra_business",
              addonCode: "extra_business",
              quantity,
            })
          : await startAddonCheckout({
              orgId,
              kind: "onboarding",
              addonCode: "onboarding",
            });

    if (result.type === "redirect") {
      await logAudit({
        teamId: ctx.teamId,
        orgId,
        actorId: ctx.agentId,
        action: "billing.addon.checkout_started",
        label: "Add-on checkout started",
        category: "Billing",
        detail: pack
          ? `${type} (${pack})`
          : type === "extra_business" && quantity > 1
            ? `${type} × ${quantity}`
            : type,
      });
      return NextResponse.json({ url: result.url });
    }
    return NextResponse.json({
      error:
        result.type === "error"
          ? result.message
          : "Could not start checkout. Please try again.",
    });
  } catch {
    return NextResponse.json({
      error: "Could not start checkout. Please try again.",
    });
  }
}
