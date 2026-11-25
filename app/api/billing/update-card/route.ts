import { NextResponse } from "next/server";

import { resolveActiveContext } from "@/lib/dashboard/active-team";
import { hasPermissionSlug } from "@/lib/access/route-guard";
import { isDbConfigured } from "@/lib/db";
import { hasSkipCash } from "@/lib/skipcash/config";
import { startCardUpdate } from "@/lib/billing/skipcash-billing";
import { logAudit } from "@/lib/audit/log";

/**
 * Starts the "update card" flow: a hosted SkipCash payment that re-tokenizes
 * a new card (see startCardUpdate). For a subscription mid-dunning, the
 * charge is the outstanding renewal (new card + arrears cleared in one step);
 * otherwise it's a nominal card-verification charge.
 *
 * Authenticated (org-scoped). Responses:
 *  - `{ url }`   → redirect to the SkipCash hosted payment page
 *  - `{ error }` → friendly message (HTTP 200 for business-rule rejections)
 */
export async function POST(): Promise<Response> {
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

  const result = await startCardUpdate(ctx.orgId);
  if (result.type === "redirect") {
    await logAudit({
      teamId: ctx.teamId,
      orgId: ctx.orgId,
      actorId: ctx.agentId,
      action: "billing.card.update_started",
      label: "Card update started",
      category: "Billing",
    });
    return NextResponse.json({ url: result.url });
  }
  return NextResponse.json({
    error:
      result.type === "error"
        ? result.message
        : "Could not start the card update. Please try again.",
  });
}
