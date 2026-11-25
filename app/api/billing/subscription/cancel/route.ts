import { NextResponse } from "next/server";

import { resolveActiveContext } from "@/lib/dashboard/active-team";
import { hasPermissionSlug } from "@/lib/access/route-guard";
import { isDbConfigured } from "@/lib/db";
import { cancelSubscription } from "@/lib/billing/skipcash-billing";
import { logAudit } from "@/lib/audit/log";

type CancelRequest = {
  mode?: "immediate" | "at_period_end";
};

/**
 * Cancels the org's plan subscription. SkipCash has no subscription object to
 * cancel — we simply stop scheduling MIT charges (see
 * lib/billing/skipcash-billing.ts).
 *
 * - `immediate`: expires the subscription now and drops the org to Free.
 * - `at_period_end`: sets `cancel_at_period_end` — the org keeps access
 *   through the end of the paid period; the billing cron expires the row
 *   (and downgrades to Free) when `next_charge_at` arrives, instead of
 *   charging it.
 */
export async function POST(req: Request): Promise<Response> {
  const ctx = await resolveActiveContext();
  if (!ctx?.orgId) {
    return NextResponse.json({ error: "Not authenticated." }, { status: 401 });
  }
  if (!(await hasPermissionSlug("settings.manage"))) {
    return NextResponse.json(
      { error: "You do not have permission to perform this action." },
      { status: 403 },
    );
  }
  if (!isDbConfigured()) {
    return NextResponse.json(
      { error: "Service unavailable." },
      { status: 503 },
    );
  }

  let body: CancelRequest;
  try {
    body = (await req.json()) as CancelRequest;
  } catch {
    return NextResponse.json({ error: "Invalid request body." }, { status: 400 });
  }
  const mode = body.mode;
  if (mode !== "immediate" && mode !== "at_period_end") {
    return NextResponse.json(
      { error: "mode must be 'immediate' or 'at_period_end'." },
      { status: 400 },
    );
  }

  try {
    const result = await cancelSubscription({
      orgId: ctx.orgId,
      kind: "plan",
      mode,
    });
    if (!result.ok) {
      return NextResponse.json(
        { error: "No active subscription found for this organization." },
        { status: 404 },
      );
    }
    await logAudit({
      teamId: ctx.teamId,
      orgId: ctx.orgId,
      actorId: ctx.agentId,
      action: "billing.subscription.cancelled",
      label:
        mode === "immediate"
          ? "Subscription cancelled (immediate)"
          : "Subscription cancellation scheduled",
      category: "Billing",
      detail:
        mode === "immediate"
          ? "Downgraded to Free now"
          : `Access until ${result.accessUntil ?? "period end"}`,
    });
    if (mode === "immediate") {
      return NextResponse.json({ cancelled: "immediate" });
    }
    return NextResponse.json({
      cancelled: "at_period_end",
      accessUntil: result.accessUntil,
    });
  } catch {
    return NextResponse.json(
      { error: "Could not cancel the subscription. Please try again." },
      { status: 500 },
    );
  }
}
