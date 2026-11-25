"use server";

import { getDashboardAuthSession } from "@/lib/auth/queries";
import { revalidateAccountUsage } from "@/lib/plans/usage";

/**
 * Drop the caller's cached account usage.
 *
 * Exists for the post-payment return page. The sidebar meter (rendered by the
 * dashboard LAYOUT) reads `getAccountUsage`, which is tag-cached for 60s, and
 * the return page's `recordPaidPayment` runs during the SAME render pass that
 * already produced that layout — so the new plan cannot appear on that request
 * no matter what the page does. A Server Action is the only context where
 * `updateTag` is legal, so the client nudges this one on mount and then
 * refreshes, which re-renders the layout against fresh numbers.
 *
 * Scoped to the caller's own org from the session — it takes no argument, so
 * it cannot be used to probe or bust another tenant's cache.
 */
export async function refreshAccountUsage(): Promise<void> {
  const auth = await getDashboardAuthSession();
  if (!auth?.orgId) return;
  revalidateAccountUsage(auth.orgId);
}
