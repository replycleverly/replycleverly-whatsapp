"use server";

import { getDashboardAuthSession } from "@/lib/auth/queries";
import {
  listBillingHistory,
  type BillingHistoryFilter,
  type BillingHistoryPage,
} from "@/lib/billing/history";
import { isDbConfigured } from "@/lib/db";

/** "yyyy-mm-dd" or null — rejects anything else (including invalid dates). */
function sanitizeDate(value: string | null | undefined): string | null {
  const trimmed = value?.trim() ?? "";
  if (!/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) return null;
  return Number.isNaN(Date.parse(`${trimmed}T00:00:00Z`)) ? null : trimmed;
}

/**
 * Fetch one page of the org's billing history (10 per page, optional
 * inclusive issue-date bounds). Called from the client-side history widget on
 * the Billing page so filtering/paging never reloads the page or touches the
 * URL. Scoped to the session's org.
 */
export async function fetchBillingHistoryAction(
  filter: BillingHistoryFilter,
): Promise<BillingHistoryPage | { error: string }> {
  const auth = await getDashboardAuthSession();
  if (!auth?.orgId) {
    return { error: "Select a business first." };
  }
  if (!isDbConfigured()) {
    return { error: "Billing is not configured." };
  }
  return await listBillingHistory(auth.orgId, {
    page: Math.max(1, Math.floor(filter.page ?? 1)),
    from: sanitizeDate(filter.from),
    to: sanitizeDate(filter.to),
  });
}
