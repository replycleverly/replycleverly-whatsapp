import { redirect } from "next/navigation";

/**
 * Agent Groups is temporarily disabled: the sidebar entry is hidden
 * (lib/dashboard/navigation.ts) and anyone who lands here — bookmark, stale
 * link, typed URL — is sent to Profile instead.
 *
 * To re-enable, restore the guarded page below and un-comment the nav entry:
 *
 *   await requireRoutePermission("/dashboard/settings/agent-groups");
 *   return <AgentGroupsPageContent />;
 *
 * The page component (components/dashboard/agent-groups/agent-groups-page-content)
 * and its Server Actions are left intact.
 */
export default async function AgentGroupsPage() {
  redirect("/dashboard/settings/profile");
}
