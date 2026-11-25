import { redirect } from "next/navigation";

import { getDashboardAuthSession } from "@/lib/auth/queries";
import {
  getTicketsPage,
  getTicketStats,
  type TicketListStatusFilter,
  type TicketListPriorityFilter,
  type TicketListDateFilter,
} from "@/lib/tickets/queries";
import { TicketsPageContent } from "@/components/dashboard/tickets/tickets-page-content";
import { getTicketCreationState } from "@/lib/tickets/eligibility";
import { PlanLockedSection } from "@/components/dashboard/integrations/plan-locked-section";
import { resolvePlanLock } from "@/components/dashboard/integrations/plan-lock";
import { fetchCurrentPlanFeatures } from "@/lib/plans/features";
import {
  hasPermissionSlug,
  requireRoutePermission,
} from "@/lib/access/route-guard";

const STATUS_VALUES: TicketListStatusFilter[] = [
  "all",
  "open",
  "pending",
  "closed",
];
const PRIORITY_VALUES: TicketListPriorityFilter[] = [
  "all",
  "LOW",
  "MEDIUM",
  "HIGH",
  "URGENT",
];
const DATE_VALUES: TicketListDateFilter[] = ["all", "today", "7", "30"];

function pick<T extends string>(value: string | undefined, allowed: T[], fallback: T): T {
  return allowed.includes(value as T) ? (value as T) : fallback;
}

type SearchParams = {
  q?: string;
  status?: string;
  priority?: string;
  date?: string;
  page?: string;
  /** Deep link from an alert: open this ticket's drawer on load. */
  ticket?: string;
};

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export default async function TicketsPage({
  searchParams,
}: {
  searchParams: Promise<SearchParams>;
}) {
  await requireRoutePermission("/dashboard/tickets");

  const auth = await getDashboardAuthSession();
  if (!auth) redirect("/auth/login");

  const teamId =
    auth.teamState.initialSelectedTeamId ?? null;
  if (!teamId) {
    return (
      <div className="rounded-[20px] border border-border bg-card p-8 text-sm text-muted-foreground">
        Select a business from the switcher to view tickets.
      </div>
    );
  }

  // Plan gate: ticketing (features.aiTicketing) unlocks on higher plans.
  const plan = await fetchCurrentPlanFeatures();
  const ticketsLock = resolvePlanLock(plan, "aiTicketing");
  if (ticketsLock.locked) {
    return (
      <PlanLockedSection
        heading="Tickets"
        subheading="Track and resolve customer issues with AI-created tickets."
        title="Tickets are not included in your plan"
        body="Let the AI open, triage, and track support tickets from conversations. Upgrade to unlock ticketing."
        minPlanLabel={ticketsLock.minPlanLabel}
      />
    );
  }

  const sp = await searchParams;
  const search = (sp.q ?? "").trim().slice(0, 200);
  const status = pick(sp.status, STATUS_VALUES, "all");
  const priority = pick(sp.priority, PRIORITY_VALUES, "all");
  const dateFilter = pick(sp.date, DATE_VALUES, "all");
  const page = Math.max(1, Number.parseInt(sp.page ?? "1", 10) || 1);

  const openTicketId = UUID_RE.test(sp.ticket ?? "") ? (sp.ticket as string) : null;

  // Every filter (status/priority/date/search) and the page itself are applied
  // server-side — only one page of matching rows ever reaches the client.
  const [ticketsPage, stats, canViewConversations, canManage, creation] =
    await Promise.all([
    getTicketsPage(teamId, { status, priority, dateFilter, search, page }),
    getTicketStats(teamId),
    // The ticket drawer links to its chat; the inbox route re-checks this.
    hasPermissionSlug("conversations.view"),
    // The switch and "New ticket" are affordances; the actions re-check this.
    hasPermissionSlug("tickets.manage"),
    getTicketCreationState(teamId),
  ]);

  return (
    <TicketsPageContent
      tickets={ticketsPage.items}
      totalCount={ticketsPage.totalCount}
      page={ticketsPage.page}
      pageSize={ticketsPage.pageSize}
      stats={stats}
      initialFilters={{ search, status, priority, dateFilter }}
      canViewConversations={canViewConversations}
      openTicketId={openTicketId}
      canManage={canManage}
      isTicketsEnabled={creation.isTicketsEnabled}
      platformTicketsEnabled={creation.platformEnabled}
    />
  );
}
