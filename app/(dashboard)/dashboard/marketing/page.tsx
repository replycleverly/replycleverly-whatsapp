import { redirect } from "next/navigation";

import { getDashboardAuthSession } from "@/lib/auth/queries";
import {
  getCampaignsForTeam,
  type CampaignStatusFilter,
} from "@/lib/marketing/queries";
import { MarketingPageContent } from "@/components/dashboard/marketing/marketing-page-content";
import { resolvePlanLock } from "@/components/dashboard/integrations/plan-lock";
import { PlanLockedSection } from "@/components/dashboard/integrations/plan-locked-section";
import { fetchCurrentPlanFeatures } from "@/lib/plans/features";
import { requireRoutePermission } from "@/lib/access/route-guard";

const STATUSES: CampaignStatusFilter[] = [
  "DRAFT",
  "SCHEDULED",
  "SENDING",
  "SENT",
  "PAUSED",
  "FAILED",
];

export default async function MarketingPage({
  searchParams,
}: {
  searchParams: Promise<{ status?: string }>;
}) {
  await requireRoutePermission("/dashboard/marketing");

  const auth = await getDashboardAuthSession();
  if (!auth) redirect("/auth/login");

  const teamId =
    auth.teamState.initialSelectedTeamId ?? null;
  if (!teamId) {
    return (
      <div className="rounded-[20px] border border-border bg-card p-8 text-sm text-muted-foreground">
        Select a business from the switcher to manage campaigns.
      </div>
    );
  }

  // Plan gate: marketing campaigns (smsCampaign / whatsappCampaign, Starter+).
  // Render a graceful locked state when the plan excludes campaigns. (The
  // separate "coming soon" overlay inside MarketingPageContent stays as-is.)
  const plan = await fetchCurrentPlanFeatures();
  const campaignsLock = resolvePlanLock(plan, "smsCampaign");
  if (campaignsLock.locked) {
    return (
      <PlanLockedSection
        heading="Marketing"
        subheading="Create SMS, WhatsApp and email campaigns to your contacts."
        title="Marketing campaigns are not included in your plan"
        body="SMS, WhatsApp and email campaigns unlock on a higher plan. Upgrade to reach your contacts with broadcast messaging."
        minPlanLabel={campaignsLock.minPlanLabel}
      />
    );
  }

  const sp = await searchParams;
  const status: CampaignStatusFilter = STATUSES.includes(
    sp?.status as CampaignStatusFilter,
  )
    ? (sp!.status as CampaignStatusFilter)
    : "ALL";

  const campaigns = await getCampaignsForTeam(teamId, status);
  return <MarketingPageContent campaigns={campaigns} status={status} />;
}
