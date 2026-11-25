import { LiveAgentsPageContent } from "@/components/dashboard/live-agents/live-agents-page-content";
import { PlanLockedSection } from "@/components/dashboard/integrations/plan-locked-section";
import { fetchPermissionGates } from "@/lib/plans/features";
import { requireRoutePermission } from "@/lib/access/route-guard";

/** plan_permissions code gating live agents (team collaboration bundle). */
const TEAM_COLLABORATION_CODE = "team_collaboration_enabled";

export default async function LiveAgentsSettingsPage() {
  await requireRoutePermission("/dashboard/settings/live-agents");

  // Fully data-driven gate: the plan_permissions code decides both access and
  // the upgrade copy's minimum plan (lowest tier whose assignment enables it).
  // Gate by plan feature, not by role — admins still manage agents once the
  // plan includes it. A missing code or transient DB failure degrades to
  // ungated rather than locking paying customers out.
  const gates = await fetchPermissionGates([TEAM_COLLABORATION_CODE]);
  console.log("[live-agents] fetched gates", { gates });
  const gate = gates[TEAM_COLLABORATION_CODE];
  if (gate && !gate.enabled) {
    return (
      <PlanLockedSection
        heading="Live Agents"
        subheading="Manage live agent availability and capacity for the selected business."
        title="Live agents are a paid feature"
        body="Letting teammates handle live chats unlocks on a higher plan. Upgrade to add and manage live agents."
        minPlanLabel={gate.minPlanLabel || "a higher"}
      />
    );
  }

  return <LiveAgentsPageContent />;
}
