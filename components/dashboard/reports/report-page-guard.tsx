import type { ReactNode } from "react";
import { redirect } from "next/navigation";

import { getDashboardAuthSession } from "@/lib/auth/queries";
import { requireRoutePermission } from "@/lib/access/route-guard";
import { fetchCurrentPlanFeatures } from "@/lib/plans/features";
import { resolvePlanLock } from "@/components/dashboard/integrations/plan-lock";
import { PlanLockedSection } from "@/components/dashboard/integrations/plan-locked-section";
import type { FeatureKey, PlanFeatures } from "@/lib/plans/entitlements";
import type { ReportExportSlug } from "@/lib/reports/export";
import { ReportExportButton } from "@/components/dashboard/reports/report-export-button";

/**
 * Shared entry guard for the Reports pages (Overview / Conversations /
 * Agents / Labels / Bookings / CSAT / Message Feedback). Runs the
 * route-permission check, resolves the active team, and applies the page's
 * plan gate — each report type has its own entitlement key
 * (conversationReports, inboxReports, labelReports, smartBooking,
 * csatReports, messageFeedbackReports). Returns either the
 * teamId + the plan's full feature matrix to render with (the Overview uses it
 * to decide which sections a Free account sees), or the blocked ReactNode
 * (upgrade card / team-picker note) to return as the page.
 */
export async function guardReportPage(opts: {
  /** Pathname passed to requireRoutePermission, e.g. "/dashboard/reports/csat". */
  route: string;
  /** Entitlement gating this report type. */
  featureKey: FeatureKey;
  heading: string;
  subheading: string;
  lockedTitle: string;
  lockedBody: string;
}): Promise<{ teamId: string; features: PlanFeatures } | { blocked: ReactNode }> {
  await requireRoutePermission(opts.route);

  const auth = await getDashboardAuthSession();
  if (!auth) redirect("/auth/login");

  const teamId = auth.teamState.initialSelectedTeamId ?? null;
  if (!teamId) {
    return {
      blocked: (
        <div className="rounded-[20px] border border-border bg-card p-8 text-sm text-muted-foreground">
          Select a business from the switcher to view reports.
        </div>
      ),
    };
  }

  const plan = await fetchCurrentPlanFeatures();
  const lock = resolvePlanLock(plan, opts.featureKey);
  if (lock.locked) {
    return {
      blocked: (
        <PlanLockedSection
          heading={opts.heading}
          subheading={opts.subheading}
          title={opts.lockedTitle}
          body={opts.lockedBody}
          minPlanLabel={lock.minPlanLabel}
        />
      ),
    };
  }

  return { teamId, features: plan.features };
}

/** Shared page header for the Reports pages. */
export function ReportPageHeader({
  heading,
  subheading,
  actions,
  exportReport,
}: {
  heading: string;
  subheading: string;
  /** Controls shown at the right of the header (e.g. a date filter). */
  actions?: ReactNode;
  /** Adds an "Export Excel" button for this report, left of `actions`. */
  exportReport?: ReportExportSlug;
}) {
  return (
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div>
        <h1 className="text-xl font-semibold tracking-tight">{heading}</h1>
        <p className="text-sm text-muted-foreground">{subheading}</p>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {exportReport ? <ReportExportButton report={exportReport} /> : null}
        {actions}
      </div>
    </div>
  );
}
