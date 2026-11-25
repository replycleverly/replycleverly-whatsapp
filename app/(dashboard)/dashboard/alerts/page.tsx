import { redirect } from "next/navigation";

import { getDashboardAuthSession } from "@/lib/auth/queries";
import {
  getAlertCategoryCounts,
  getAlertsPage,
  getUnreadAlertCount,
} from "@/lib/alerts/queries";
import { isAlertCategory } from "@/lib/alerts/categories";
import { AlertsPageContent } from "@/components/dashboard/alerts/alerts-page-content";
import { requireRoutePermission } from "@/lib/access/route-guard";

export default async function AlertsPage({
  searchParams,
}: {
  searchParams: Promise<{
    filter?: string;
    category?: string;
    q?: string;
    cursor?: string;
  }>;
}) {
  await requireRoutePermission("/dashboard/alerts");

  const auth = await getDashboardAuthSession();
  if (!auth) redirect("/auth/login");

  const teamId =
    auth.teamState.initialSelectedTeamId ?? null;
  if (!teamId) {
    return (
      <div className="rounded-[20px] border border-border bg-card p-8 text-sm text-muted-foreground">
        Select a business from the switcher to view alerts.
      </div>
    );
  }

  const sp = await searchParams;
  const onlyUnread = sp?.filter === "unread";
  const rawCategory = typeof sp?.category === "string" ? sp.category : null;
  const category = isAlertCategory(rawCategory) ? rawCategory : null;
  const search = (sp?.q ?? "").trim().slice(0, 200);
  const cursor = typeof sp?.cursor === "string" ? sp.cursor : null;

  // Unread/category filters, search, and the pagination window are all applied
  // in the database — only one page of matching rows reaches the client.
  const [alertsPage, unreadCount, categoryCounts] = await Promise.all([
    getAlertsPage(teamId, { onlyUnread, category, search, cursor }),
    getUnreadAlertCount(teamId),
    getAlertCategoryCounts(teamId),
  ]);

  return (
    <AlertsPageContent
      alerts={alertsPage.items}
      onlyUnread={onlyUnread}
      activeCategory={category}
      search={search}
      cursor={cursor}
      nextCursor={alertsPage.nextCursor}
      unreadCount={unreadCount}
      categoryCounts={categoryCounts}
    />
  );
}
