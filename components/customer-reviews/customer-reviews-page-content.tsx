"use client";

import type { GatedReviewChannel } from "@/components/customer-reviews/constants";
import { CustomerReviewsWizard } from "@/components/customer-reviews/customer-reviews-wizard";
import { useSelectedTeam } from "@/hooks/use-selected-team";

export function CustomerReviewsPageContent({
  catalog,
}: {
  /** Review platforms (category 'review'), plan gates already resolved. */
  catalog: GatedReviewChannel[];
}) {
  const { selectedTeamId } = useSelectedTeam();

  // Full-bleed: cancel the dashboard <main> padding so the wizard's step panel
  // sits flush against the sidebar (matches the mockup's docked layout).
  return (
    <div className="flex h-full w-full overflow-hidden">
      <CustomerReviewsWizard teamId={selectedTeamId} catalog={catalog} />
    </div>
  );
}
