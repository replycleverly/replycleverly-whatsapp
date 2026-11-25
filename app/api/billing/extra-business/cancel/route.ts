import { NextResponse } from "next/server";

import { resolveActiveContext } from "@/lib/dashboard/active-team";
import { hasPermissionSlug } from "@/lib/access/route-guard";
import { isDbConfigured } from "@/lib/db";
import { cancelSubscription } from "@/lib/billing/skipcash-billing";
import { logAudit } from "@/lib/audit/log";

type CancelRequest = {
  /** `organization_subscriptions.id` of the batch to cancel. */
  subscriptionRowId?: string;
};

/**
 * Cancels ONE additional-business purchase at the end of its paid period.
 *
 * Always `at_period_end`: the batch is paid for through `ends_at`, and the
 * billing cron expires the row (dropping `organizations.extra_businesses` by
 * that row's quantity) when `next_charge_at` arrives instead of charging it.
 * `immediate` is deliberately not exposed — no self-serve flow should take
 * away capacity the customer has already paid for.
 *
 * The row id is required, not implied: an org may hold several active batches
 * (checkout allows repeat purchases), and each has its own quantity and
 * renewal date. Passing it explicitly is what makes the button the user
 * pressed cancel the batch they were looking at.
 *
 * Cancelling never deletes businesses. The org simply goes back to a lower
 * limit — `lib/business/vendor-client-limit.ts` only blocks CREATING another
 * one — so an org sitting above the new limit keeps everything it has.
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
    return NextResponse.json({ error: "Service unavailable." }, { status: 503 });
  }

  let body: CancelRequest;
  try {
    body = (await req.json()) as CancelRequest;
  } catch {
    return NextResponse.json(
      { error: "Invalid request body." },
      { status: 400 },
    );
  }
  const rowId = (body.subscriptionRowId ?? "").trim();
  if (!rowId) {
    return NextResponse.json(
      { error: "subscriptionRowId is required." },
      { status: 400 },
    );
  }

  try {
    // cancelSubscription scopes the row to this org, so an id from another
    // tenant simply finds nothing.
    const result = await cancelSubscription({
      orgId: ctx.orgId,
      kind: "extra_business",
      mode: "at_period_end",
      rowId,
    });
    if (!result.ok) {
      return NextResponse.json(
        { error: "That additional business purchase is no longer active." },
        { status: 404 },
      );
    }
    await logAudit({
      teamId: ctx.teamId,
      orgId: ctx.orgId,
      actorId: ctx.agentId,
      action: "billing.extra_business.cancelled",
      label: "Additional business cancellation scheduled",
      category: "Billing",
      detail: `Active until ${result.accessUntil ?? "period end"}`,
    });
    return NextResponse.json({
      cancelled: "at_period_end",
      accessUntil: result.accessUntil,
    });
  } catch {
    return NextResponse.json(
      { error: "Could not cancel this purchase. Please try again." },
      { status: 500 },
    );
  }
}
