import { NextResponse, type NextRequest } from "next/server";

import { getDashboardAuthSession } from "@/lib/auth/queries";
import { loadRouteAccess } from "@/lib/access/route-guard";
import { canAccessRoute } from "@/lib/access/route-permissions";
import { fetchCurrentPlanFeatures } from "@/lib/plans/features";
import { buildReportWorkbook, getReportExport, type ReportExportSlug } from "@/lib/reports/export";

export const dynamic = "force-dynamic";

function refuse(status: number, message: string) {
  return NextResponse.json({ error: message }, { status });
}

/**
 * GET /api/reports/export/<report>?range=…&from=…&to=…[&period=…]
 *
 * Streams the report as an .xlsx. Re-runs every check its page runs — route
 * permission, selected business, plan entitlement — since this URL is
 * callable directly, then builds the file from the same queries and window.
 */
export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ report: string }> },
) {
  const { report: slug } = await params;
  const report = getReportExport(slug);
  if (!report) return refuse(404, "That report does not exist.");

  const access = await loadRouteAccess();
  if (!access) return refuse(401, "Sign in to export reports.");
  if (!canAccessRoute(report.route, access)) {
    return refuse(403, "You don't have permission to view reports.");
  }

  const auth = await getDashboardAuthSession();
  if (!auth) return refuse(401, "Sign in to export reports.");
  const teamId = auth.teamState.initialSelectedTeamId ?? null;
  if (!teamId) {
    return refuse(400, "Select a business from the switcher to export reports.");
  }

  const plan = await fetchCurrentPlanFeatures();
  if (!plan.features[report.featureKey]) {
    return refuse(403, report.lockedMessage);
  }

  const search = request.nextUrl.searchParams;
  const { buffer, filename } = await buildReportWorkbook(
    slug as ReportExportSlug,
    report,
    {
      teamId,
      features: plan.features,
      params: {
        range: search.get("range"),
        from: search.get("from"),
        to: search.get("to"),
        period: search.get("period"),
        channel: search.get("channel"),
      },
    },
  );

  return new NextResponse(new Uint8Array(buffer), {
    headers: {
      "Content-Type":
        "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": `attachment; filename="${filename}"`,
      "Cache-Control": "no-store",
    },
  });
}
