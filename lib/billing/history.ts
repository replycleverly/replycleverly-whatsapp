import "server-only";

import { listInvoicesPageForOrg } from "@/lib/billing/invoices";

export type BillingHistoryItem = {
  id: string;
  /** Unix seconds. */
  date: number;
  description: string;
  /** Major units (e.g. USD), not cents. */
  amount: number;
  currency: string;
  status: string;
  receiptUrl: string | null;
};

export const BILLING_HISTORY_PAGE_SIZE = 10;

export type BillingHistoryFilter = {
  /** 1-based page number; defaults to the first page. */
  page?: number;
  /** Inclusive issue-date bounds, "yyyy-mm-dd". */
  from?: string | null;
  to?: string | null;
};

export type BillingHistoryPage = {
  items: BillingHistoryItem[];
  /** Total invoices matching the date filter (across all pages). */
  total: number;
  /** The 1-based page actually served (clamped to ≥ 1). */
  page: number;
  pageCount: number;
  pageSize: number;
};

/**
 * Billing history for the Billing page, read from our own `invoices` table —
 * with SkipCash we are the system of record for charges (SkipCash has no
 * invoice API; every successful payment writes one row via
 * lib/billing/invoices.ts). Server-side paginated (10 per page) with optional
 * inclusive issue-date bounds. The receipt link goes to the in-app invoice
 * page.
 */
export async function listBillingHistory(
  orgId: string,
  filter: BillingHistoryFilter = {},
): Promise<BillingHistoryPage> {
  const pageSize = BILLING_HISTORY_PAGE_SIZE;
  const page = Math.max(1, Math.floor(filter.page ?? 1));
  const { rows, total } = await listInvoicesPageForOrg(orgId, {
    limit: pageSize,
    offset: (page - 1) * pageSize,
    from: filter.from ?? null,
    to: filter.to ?? null,
  });
  return {
    items: rows.map((invoice) => ({
      id: invoice.id,
      date: Math.floor(invoice.issuedAt.getTime() / 1000),
      description:
        invoice.lineItems[0]?.description ?? invoice.publicInvoiceNumber,
      amount: Number(invoice.total),
      currency: invoice.currency,
      status: invoice.status.toLowerCase(),
      receiptUrl: `/dashboard/settings/billing/invoices/${invoice.id}`,
    })),
    total,
    page,
    pageCount: Math.max(1, Math.ceil(total / pageSize)),
    pageSize,
  };
}
