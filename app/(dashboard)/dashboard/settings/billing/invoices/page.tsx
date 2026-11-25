import { eq } from "drizzle-orm";

import {
  BillingAddress,
  type BillingAddressValue,
} from "@/components/dashboard/billing/billing-address";
import { BillingHistory } from "@/components/dashboard/billing/billing-history";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { getDashboardAuthSession } from "@/lib/auth/queries";
import { getDb, isDbConfigured } from "@/lib/db";
import { organizations } from "@/lib/db/schema";
import {
  listBillingHistory,
  type BillingHistoryFilter,
  type BillingHistoryPage,
} from "@/lib/billing/history";
import { requireRoutePermission } from "@/lib/access/route-guard";

const EMPTY_ADDRESS: BillingAddressValue = {
  name: null,
  company: null,
  address1: null,
  address2: null,
  city: null,
  state: null,
  country: null,
  postalCode: null,
};

const EMPTY_HISTORY: BillingHistoryPage = {
  items: [],
  total: 0,
  page: 1,
  pageCount: 1,
  pageSize: 10,
};

/**
 * Everything invoice-facing for the current organization: the address printed
 * on invoices and the issued-invoice list. Org-scoped, like the Billing page
 * it was split out of — same `settings.view` gate (the /dashboard/settings
 * prefix rule in lib/access/route-permissions.ts covers both).
 */
async function loadInvoices(historyFilter: BillingHistoryFilter): Promise<{
  billingAddress: BillingAddressValue;
  history: BillingHistoryPage;
} | null> {
  if (!isDbConfigured()) return null;
  const auth = await getDashboardAuthSession();
  if (!auth?.orgId) return null;

  let billingAddress: BillingAddressValue = EMPTY_ADDRESS;
  let history: BillingHistoryPage = EMPTY_HISTORY;

  try {
    const db = getDb();
    const [org] = await db
      .select({
        billingFirstName: organizations.billingFirstName,
        billingLastName: organizations.billingLastName,
        billingCompany: organizations.billingCompany,
        billingAddress1: organizations.billingAddress1,
        billingAddress2: organizations.billingAddress2,
        billingCity: organizations.billingCity,
        billingState: organizations.billingState,
        billingCountry: organizations.billingCountry,
        billingPostalCode: organizations.billingPostalCode,
      })
      .from(organizations)
      .where(eq(organizations.id, auth.orgId))
      .limit(1);

    if (org) {
      billingAddress = {
        name:
          [org.billingFirstName, org.billingLastName]
            .filter(Boolean)
            .join(" ")
            .trim() || null,
        company: org.billingCompany,
        address1: org.billingAddress1,
        address2: org.billingAddress2,
        city: org.billingCity,
        state: org.billingState,
        country: org.billingCountry,
        postalCode: org.billingPostalCode,
      };
    }
  } catch {
    // Leave the address blank — the form still renders and can be saved.
  }

  // One row per successful charge (see lib/billing/history.ts). Isolated so a
  // hiccup only blanks the list, not the address card above it.
  try {
    history = await listBillingHistory(auth.orgId, historyFilter);
  } catch {
    // Leave history empty — the page still renders everything else.
  }

  return { billingAddress, history };
}

export default async function InvoicesPage() {
  await requireRoutePermission("/dashboard/settings/billing/invoices");

  // First history page is server-rendered; the BillingHistory widget filters
  // and pages client-side (via a server action) without reloading the page.
  const data = await loadInvoices({ page: 1 });

  if (!data) {
    return (
      <div className="mx-auto w-full max-w-4xl">
        <h1 className="font-display text-2xl font-extrabold tracking-tight text-foreground md:text-3xl">
          Invoices
        </h1>
        <p className="mt-2 text-sm text-muted-foreground">
          Select a business from the switcher to view invoices.
        </p>
      </div>
    );
  }

  return (
    <div className="mx-auto flex w-full max-w-4xl flex-col gap-6">
      <div>
        <h1 className="font-display text-2xl font-extrabold tracking-tight text-foreground md:text-3xl">
          Invoices
        </h1>
        <p className="mt-2 text-sm text-muted-foreground">
          Your invoice address and every invoice issued on this account.
        </p>
      </div>

      {/* 1. Invoice address */}
      <Card className="dashboard-card">
        <CardHeader className="pb-4">
          <CardTitle className="font-display text-lg font-bold text-foreground">
            Invoice address
          </CardTitle>
          <CardDescription className="text-muted-foreground">
            Shown on your invoices. Changing it affects future invoices only.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <BillingAddress initial={data.billingAddress} />
        </CardContent>
      </Card>

      {/* 2. Invoices */}
      <Card className="dashboard-card">
        <CardHeader className="pb-4">
          <CardTitle className="font-display text-lg font-bold text-foreground">
            Invoices
          </CardTitle>
          <CardDescription className="text-muted-foreground">
            Your past invoices and receipts, ready to download.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <BillingHistory initial={data.history} />
        </CardContent>
      </Card>
    </div>
  );
}
