import { NextResponse } from "next/server";
import { eq } from "drizzle-orm";

import { resolveActiveContext } from "@/lib/dashboard/active-team";
import { hasPermissionSlug } from "@/lib/access/route-guard";
import { getDb, isDbConfigured } from "@/lib/db";
import { organizations } from "@/lib/db/schema";
import { hasSkipCash } from "@/lib/skipcash/config";
import { startAddonCheckout } from "@/lib/billing/skipcash-billing";
import { COUPON_PLANS_ONLY_ERROR, hasCouponCode } from "@/lib/billing/coupons";
import { logAudit } from "@/lib/audit/log";
import { isWhitelabelActiveForOrg } from "@/lib/plans/whitelabel";
import { ADDON_REQUIRES_PAID_PLAN_ERROR, isOrgSubscribed } from "@/lib/plans/addons";

/**
 * Starts a SkipCash hosted payment for the whitelabel add-on ($25/mo,
 * anniversary-billed, renewed by the billing cron via MIT).
 *
 * Org-level, not per-business — Scale/Enterprise plans already include it via
 * the `whitelabel_enabled` plan permission (see lib/plans/whitelabel.ts), so
 * this self-serve purchase is only relevant below Scale. Rejects if the org
 * already has it active either way, to avoid a redundant subscription.
 *
 * On the confirming webhook, `organizations.stripe_whitelabel_subscription_id`
 * is set to the new subscription id (the column now carries SkipCash-era
 * `scs_` ids); on cancellation/expiry it's cleared. Returns `{ url }`, or
 * HTTP 200 `{ error }` when billing is not configured.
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

    if (await isWhitelabelActiveForOrg(orgId)) {
      return NextResponse.json({
        error: "Whitelabel is already active for this organization.",
      });
    }

    // Body is optional (the AI-agent wizard posts without one); it may carry
    // a coupon code, which whitelabel never accepts (coupons are plan-checkout
    // only): refuse rather than silently ignore it.
    try {
      const body = (await req.json()) as { couponCode?: unknown };
      if (hasCouponCode(body.couponCode)) {
        return NextResponse.json({ error: COUPON_PLANS_ONLY_ERROR });
      }
    } catch {
      /* empty body */
    }

    const result = await startAddonCheckout({
      orgId,
      kind: "whitelabel",
      addonCode: "whitelabel",
    });

    if (result.type === "redirect") {
      await logAudit({
        teamId: ctx.teamId,
        orgId,
        actorId: ctx.agentId,
        action: "billing.whitelabel.checkout_started",
        label: "Whitelabel checkout started",
        category: "Billing",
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
