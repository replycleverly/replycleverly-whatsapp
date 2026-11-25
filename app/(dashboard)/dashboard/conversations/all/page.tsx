import { Suspense } from "react";

import { AllConversationsPageContent } from "@/components/dashboard/conversations/all-conversations-page-content";
import { getDashboardAuthSession } from "@/lib/auth/queries";
import { getTicketCreationState } from "@/lib/tickets/eligibility";
import {
  hasPermissionSlug,
  requireRoutePermission,
} from "@/lib/access/route-guard";

export default async function AllConversationsPage() {
  await requireRoutePermission("/dashboard/conversations/all");

  // The panel button is an affordance; createTicketAction re-checks this.
  const canCreateTickets = await hasPermissionSlug("tickets.manage");

  // Same rule, same reason as createTicketAction's gate.
  const auth = await getDashboardAuthSession();
  const teamId = auth?.teamState.initialSelectedTeamId ?? null;
  const ticketGate = teamId
    ? (await getTicketCreationState(teamId)).gate
    : null;
  const ticketsBlockedReason =
    ticketGate && !ticketGate.allowed ? ticketGate.reason : null;

  // AllConversationsPageContent reads the `view` query param via
  // useSearchParams(), which must be wrapped in a Suspense boundary.
  return (
    <Suspense fallback={null}>
      <AllConversationsPageContent
        canCreateTickets={canCreateTickets}
        ticketsBlockedReason={ticketsBlockedReason}
      />
    </Suspense>
  );
}
