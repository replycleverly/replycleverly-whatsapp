import { NextResponse } from "next/server";
import { eq } from "drizzle-orm";

import { resolveActiveContext } from "@/lib/dashboard/active-team";
import { hasPermissionSlug } from "@/lib/access/route-guard";
import { getDb, isDbConfigured } from "@/lib/db";
import { organizations } from "@/lib/db/schema";
import { hasSkipCash } from "@/lib/skipcash/config";
import { startPlanCheckout } from "@/lib/billing/skipcash-billing";
import { revalidateAccountUsageOutsideAction } from "@/lib/plans/usage";
import { logAudit } from "@/lib/audit/log";
import {
  isCheckoutInterval,
  type CheckoutInterval,
} from "@/lib/billing/config";

type CheckoutRequest = {
  plan?: string;
  interval?: string;
  /** Optional coupon code — discounts the first payment of a new subscription. */
  couponCode?: string;
};

/**
 * Starts (or changes) the org's plan subscription via SkipCash.
 *
 * The plan is any pricing_plans.id the org may buy: one on public sale, or one
 * staff offered to this org (org_plan_offers) — see lib/billing/plan-eligibility.ts.
 *
 * Authenticated (org-scoped). Response shapes the billing UI handles:
 *  - `{ url }`            → redirect to the SkipCash hosted payment page
 *                           (first subscription, or an upgrade with no saved
 *                           card). The page tokenizes the card for recurring
 *                           MIT charges.
 *  - `{ upgraded, plan }` → the upgrade was charged immediately against the
 *                           saved card (prorated difference); no redirect.
 *  - `{ scheduled, plan, effectiveDate }` → downgrade recorded; it applies at
 *                           the next renewal.
 *  - `{ error }`          → friendly message (HTTP 200 for business-rule
 *                           rejections so the UI shows it inline).
 *
 * Monthly plans are billed on the 1st (first charge prorated); yearly plans
 * charge the 12-month price for 14 months of service.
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

  let body: CheckoutRequest;
  try {
    body = (await req.json()) as CheckoutRequest;
  } catch {
    return NextResponse.json(
      { error: "Invalid request body." },
      { status: 400 },
    );
  }

  const plan = (body.plan ?? "").trim();
  const interval = (body.interval ?? "monthly").trim();

  // Whether this org may buy this plan is decided in startPlanCheckout
  // (public plan, or an offer from staff) — here only the shape is checked.
  if (!plan) {
    return NextResponse.json(
      { error: "Choose a plan." },
      { status: 400 },
    );
  }
  if (!isCheckoutInterval(interval)) {
    return NextResponse.json(
      { error: "Choose a valid billing interval." },
      { status: 400 },
    );
  }

  if (!hasSkipCash()) {
    return NextResponse.json({
      error: "Billing is not configured yet. Please contact support.",
    });
  }

  const typedPlan = plan;
  const typedInterval: CheckoutInterval = interval;
  const orgId = ctx.orgId;

  const [org] = await getDb()
    .select({ id: organizations.id })
    .from(organizations)
    .where(eq(organizations.id, orgId))
    .limit(1);
  if (!org) {
    return NextResponse.json(
      { error: "Organization not found." },
      { status: 404 },
    );
  }

  try {
    const result = await startPlanCheckout({
      orgId,
      plan: typedPlan,
      interval: typedInterval,
      couponCode: typeof body.couponCode === "string" ? body.couponCode : null,
    });
    console.log("SkipCash checkout result", result);
    switch (result.type) {
      case "redirect":
        await logAudit({
          teamId: ctx.teamId ?? "",
          orgId,
          actorId: ctx.agentId,
          action: "billing.checkout.started",
          label: "Plan checkout started",
          category: "Billing",
          detail: `${typedPlan} (${typedInterval})`,
        });
        return NextResponse.json({ url: result.url });
      case "upgraded":
        // MIT upgrades switch the plan inline — no webhook, no return page, so
        // nothing else drops the 60s usage tag. Without this the billing page
        // AND the sidebar meter keep rendering the OLD plan after a successful
        // charge, which reads as "the upgrade did nothing".
        revalidateAccountUsageOutsideAction(orgId);
        await logAudit({
          teamId: ctx.teamId ?? "",
          orgId,
          actorId: ctx.agentId,
          action: "billing.plan.upgraded",
          label: "Plan upgraded",
          category: "Billing",
          detail: `${result.plan} (${typedInterval})`,
        });
        return NextResponse.json({
          upgraded: true,
          plan: result.plan,
          charged: result.charged,
        });
      case "downgrade_scheduled":
        await logAudit({
          teamId: ctx.teamId ?? "",
          orgId,
          actorId: ctx.agentId,
          action: "billing.plan.downgrade_scheduled",
          label: "Plan downgrade scheduled",
          category: "Billing",
          detail: `${result.plan}, effective ${result.effectiveDate}`,
        });
        return NextResponse.json({
          scheduled: true,
          plan: result.plan,
          effectiveDate: result.effectiveDate,
        });
      case "error":
        return NextResponse.json({ error: result.message });
    }
  } catch (error) {
    console.log("Error starting checkout", error);
    return NextResponse.json({
      error: "Could not start checkout. Please try again.",
    });
  }
}
