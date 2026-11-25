import { NextResponse } from "next/server";

import { resolveActiveContext } from "@/lib/dashboard/active-team";
import { hasPermissionSlug } from "@/lib/access/route-guard";
import { isDbConfigured } from "@/lib/db";
import { cancelSubscription } from "@/lib/billing/skipcash-billing";
import { logAudit } from "@/lib/audit/log";

/**
 * Cancels the org's active AI credit booster subscription immediately (stops
 * scheduling its recurring MIT charge — no gateway call needed).
 * Already-granted credits are not clawed back. Required before starting a
 * new booster checkout for a different tier — see app/api/billing/addon
 * (checkout rejects a new booster while one is already active).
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
      kind: "credit_booster",
      mode: "immediate",
    });
    if (!result.ok) {
      return NextResponse.json(
        { error: "No active booster found for this organization." },
        { status: 404 },
      );
    }
    await logAudit({
      teamId: ctx.teamId,
      orgId: ctx.orgId,
      actorId: ctx.agentId,
      action: "billing.addon.cancelled",
      label: "AI credit booster cancelled",
      category: "Billing",
    });
    return NextResponse.json({ cancelled: true });
  } catch {
    return NextResponse.json(
      { error: "Could not cancel the booster. Please try again." },
      { status: 500 },
    );
  }
}
