"use client";

import { CustomerServiceWizard } from "@/components/customer-service/customer-service-wizard";
import { useSelectedTeam } from "@/hooks/use-selected-team";

export function CustomerServicePageContent() {
  const { selectedTeamId } = useSelectedTeam();

  // Full-bleed: cancel the dashboard <main> padding so the wizard's step panel
  // sits flush against the sidebar (matches the mockup's docked layout).
  return (
    <div className="flex h-full w-full overflow-hidden">
      <CustomerServiceWizard teamId={selectedTeamId} />
    </div>
  );
}
