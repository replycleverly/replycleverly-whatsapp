import { NextResponse } from "next/server";

import { resolveActiveContext } from "@/lib/dashboard/active-team";
import { hasPermissionSlug } from "@/lib/access/route-guard";
import { isDbConfigured } from "@/lib/db";
import { cancelSubscription } from "@/lib/billing/skipcash-billing";
import { logAudit } from "@/lib/audit/log";

/**
 * Cancels the org's paid whitelabel subscription immediately (stops
 * scheduling its recurring MIT charge — no gateway call needed). Only
 * relevant for orgs below Scale who bought it as a $25/mo add-on —
 * Scale/Enterprise get it included via the whitelabel_enabled plan
 * permission and don't have a subscription to cancel (see
 * lib/plans/whitelabel.ts).
 */
export async function POST(): Promise<Response> {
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

  try {
    const result = await cancelSubscription({
      orgId: ctx.orgId,
      kind: "whitelabel",
      mode: "immediate",
    });
    if (!result.ok) {
      return NextResponse.json(
        { error: "No active whitelabel subscription found for this organization." },
        { status: 404 },
      );
    }
    await logAudit({
      teamId: ctx.teamId,
      orgId: ctx.orgId,
      actorId: ctx.agentId,
      action: "billing.whitelabel.cancelled",
      label: "Whitelabel add-on cancelled",
      category: "Billing",
    });
    return NextResponse.json({ cancelled: true });
  } catch {
    return NextResponse.json(
      { error: "Could not cancel whitelabel. Please try again." },
      { status: 500 },
    );
  }
}
