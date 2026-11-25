import { redirect } from "next/navigation";

import { getDashboardAuthSession } from "@/lib/auth/queries";
import { getContactsPage } from "@/lib/contacts/queries";
import { getTeamLabels } from "@/lib/labels/queries";
import { isDbConfigured } from "@/lib/db";
import { ContactsPageContent } from "@/components/dashboard/contacts/contacts-page-content";
import { fetchCurrentPlanFeatures } from "@/lib/plans/features";
import { requireRoutePermission } from "@/lib/access/route-guard";

export default async function ContactsPage({
  searchParams,
}: {
  searchParams: Promise<{ q?: string }>;
}) {
  await requireRoutePermission("/dashboard/contacts");

  const auth = await getDashboardAuthSession();
  if (!auth) {
    redirect("/auth/login");
  }

  const teamId =
    auth.teamState.initialSelectedTeamId ?? null;

  if (!teamId) {
    return (
      <div className="rounded-[20px] border border-border bg-card p-8 text-sm text-muted-foreground">
        Select a business from the switcher to view its contacts.
      </div>
    );
  }

  // Server-side search (`?q=`, kept in the URL by the search box) + the first
  // page of cursor-based results; the client loads further pages via
  // listContactsPageAction.
  const sp = await searchParams;
  const search = (sp?.q ?? "").trim().slice(0, 200);

  const [page, labels, plan] = await Promise.all([
    getContactsPage(teamId, { search }),
    isDbConfigured() ? getTeamLabels(teamId) : Promise.resolve([]),
    fetchCurrentPlanFeatures(),
  ]);

  return (
    <ContactsPageContent
      contacts={page.items}
      nextCursor={page.nextCursor}
      totalCount={page.totalCount}
      initialSearch={search}
      labels={labels}
      canDownloadContacts={plan.features.downloadContacts}
    />
  );
}
