"use client";

import { AiAgentWizard } from "@/components/ai-agent/ai-agent-wizard";
import { useSelectedTeam } from "@/hooks/use-selected-team";

export function AiAgentPageContent() {
  const { selectedTeamId } = useSelectedTeam();

  // Full-bleed: cancel the dashboard <main> padding so the wizard's step panel
  // sits flush against the sidebar (matches the mockup's docked layout).
  return (
    <div className="flex h-full w-full overflow-hidden">
      <AiAgentWizard teamId={selectedTeamId} />
    </div>
  );
}
