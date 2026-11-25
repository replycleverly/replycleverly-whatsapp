import { Suspense } from "react";

import { MembersPageContent } from "@/components/dashboard/members-page-content";
import { MembersPageSkeleton } from "@/components/dashboard/members-page-skeleton";
import { PlanLockedSection } from "@/components/dashboard/integrations/plan-locked-section";
import { resolvePlanLock } from "@/components/dashboard/integrations/plan-lock";
import { fetchCurrentPlanFeatures } from "@/lib/plans/features";
import { requireRoutePermission } from "@/lib/access/route-guard";

export default async function MembersPage() {
  await requireRoutePermission("/dashboard/settings/members");

  // Team collaboration (members & roles) is a paid feature. Gate by plan
  // feature, not by role — owners/admins still manage once the plan includes it.
  const plan = await fetchCurrentPlanFeatures();
  const lock = resolvePlanLock(plan, "rolesPermissions");
  if (lock.locked) {
    return (
      <PlanLockedSection
        heading="Team members"
        subheading="Manage team members and their access for the selected business."
        title="Team collaboration is a paid feature"
        body="Inviting team members and assigning roles unlocks on a higher plan. Upgrade to build and manage your team."
        minPlanLabel={lock.minPlanLabel}
      />
    );
  }

  return (
    <Suspense fallback={<MembersPageSkeleton />}>
      <MembersPageContent />
    </Suspense>
  );
}
