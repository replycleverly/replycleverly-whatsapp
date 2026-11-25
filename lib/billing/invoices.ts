import "server-only";

import { and, desc, eq, gte, lte, sql } from "drizzle-orm";

import {
  getDb,
  isDbConfigured,
  type DbClient,
  type DbTransaction,
} from "@/lib/db";
import {
  invoices,
  organizations,
  type Invoice,
  type InvoiceBillTo,
  type InvoiceLineItem,
  type SubscriptionKind,
} from "@/lib/db/schema";

/**
 * Invoice service. Invoices are issued on every SUCCESSFUL payment (SkipCash
 * has no invoice API), so this is the single writer. The SkipCash webhook calls
 * {@link createInvoiceForPayment} when the first subscription payment is
 * confirmed, and the recurring billing cron worker calls it after each
 * successful MIT charge. Writes are idempotent per SkipCash payment id, so a
 * re-delivered webhook never double-issues.
 */

/** Round a decimal string to a 2dp string (invoices are shown to 2 decimals). */
function money(value: string | number): string {
  const n = typeof value === "number" ? value : Number(value);
  return (Number.isFinite(n) ? n : 0).toFixed(2);
}

export type CreateInvoiceInput = {
  orgId: string;
  kind?: SubscriptionKind;
  planId?: string | null;
  /** Human label for the line item, e.g. "Growth plan (monthly)". */
  description: string;
  /** Charged amount as a decimal string/number (before any discount). */
  amount: string | number;
  /** Optional discount applied to reach `total` (defaults to 0). */
  discount?: string | number;
  /** Coupon code that produced `discount`, shown on the receipt. */
  couponCode?: string | null;
  /** Human-readable coupon terms, e.g. "20% off" (see couponDiscountLabel). */
  couponDiscountLabel?: string | null;
  /** Display currency — always USD for tenant-facing invoices. */
  currency?: string;
  /* Settlement audit trail (never shown to the end user):
     the USD→gateway rate and what the gateway actually charged. */
  conversionRate?: string | number;
  chargedAmount?: string | number | null;
  chargedCurrency?: string | null;
  subscriptionId?: string | null;
  /** SkipCash payment id — the idempotency key. */
  skipcashPaymentId?: string | null;
  transactionId?: string | null;
  periodStart?: string | null;
  periodEnd?: string | null;
  billTo?: InvoiceBillTo | null;
  cardBrand?: string | null;
  cardLast4?: string | null;
};

/**
 * Issue an invoice for a successful payment. Idempotent: if an invoice already
 * exists for `skipcashPaymentId`, the existing one is returned with
 * `created: false` — billing side effects (entitlement grants, period
 * extensions) key off that flag so a re-delivered webhook or a webhook racing
 * the cron never applies them twice.
 *
 * Neither number is set here: `invoice_number` is assigned atomically from
 * `invoice_number_seq` below, and `public_invoice_number` — the customer-facing
 * one — comes from the column DEFAULT, so it cannot be forgotten by a caller.
 */
export async function createInvoiceForPayment(
  input: CreateInvoiceInput,
  // Callers that bundle the invoice with other writes (activation,
  // plan switch, renewal) pass their open transaction here.
  db: DbClient | DbTransaction = getDb(),
): Promise<{ invoice: Invoice; created: boolean }> {
  // Snapshot the billing party from the org unless the caller supplied one —
  // invoices are immutable, so a later address change never alters past ones.
  let billTo = input.billTo ?? null;
  if (!billTo) {
    const [org] = await db
      .select({
        name: organizations.name,
        company: organizations.billingCompany,
        firstName: organizations.billingFirstName,
        lastName: organizations.billingLastName,
        email: organizations.billingEmail,
        address1: organizations.billingAddress1,
        address2: organizations.billingAddress2,
        city: organizations.billingCity,
        state: organizations.billingState,
        country: organizations.billingCountry,
        postalCode: organizations.billingPostalCode,
      })
      .from(organizations)
      .where(eq(organizations.id, input.orgId))
      .limit(1);
    if (org) {
      const name =
        [org.firstName, org.lastName].filter(Boolean).join(" ").trim() || null;
      billTo = {
        organization: org.company ?? org.name ?? null,
        name,
        email: org.email ?? null,
        address1: org.address1 ?? null,
        address2: org.address2 ?? null,
        city: org.city ?? null,
        state: org.state ?? null,
        country: org.country ?? null,
        postalCode: org.postalCode ?? null,
      };
    }
  }

  const subtotal = money(input.amount);
  const discount = money(input.discount ?? 0);
  const total = money(Number(subtotal) - Number(discount));

  const lineItems: InvoiceLineItem[] = [
    {
      description: input.description,
      quantity: 1,
      unitAmount: subtotal,
      amount: subtotal,
    },
  ];

  const inserted = await db
    .insert(invoices)
    .values({
      orgId: input.orgId,
      // Assigned by the DB sequence so numbering is atomic and gap-tolerant.
      invoiceNumber: sql`'INV-' || lpad(nextval('invoice_number_seq')::text, 6, '0')`,
      kind: input.kind ?? "plan",
      planId: input.planId ?? null,
      subscriptionId: input.subscriptionId ?? null,
      skipcashPaymentId: input.skipcashPaymentId ?? null,
      transactionId: input.transactionId ?? null,
      status: "PAID",
      currency: input.currency ?? "USD",
      conversionRate:
        input.conversionRate !== undefined ? String(input.conversionRate) : "1",
      chargedAmount:
        input.chargedAmount !== undefined && input.chargedAmount !== null
          ? money(input.chargedAmount)
          : null,
      chargedCurrency: input.chargedCurrency ?? null,
      subtotal,
      discount,
      total,
      couponCode: input.couponCode ?? null,
      couponDiscount: input.couponDiscountLabel ?? null,
      lineItems,
      billTo,
      periodStart: input.periodStart ?? null,
      periodEnd: input.periodEnd ?? null,
      cardBrand: input.cardBrand ?? null,
      cardLast4: input.cardLast4 ?? null,
    })
    // Idempotent on the SkipCash payment id (webhook may be re-delivered).
    .onConflictDoNothing({ target: invoices.skipcashPaymentId })
    .returning();

  if (inserted[0]) return { invoice: inserted[0], created: true };

  // Conflict → an invoice already exists for this payment; return it.
  if (input.skipcashPaymentId) {
    const existing = await db
      .select()
      .from(invoices)
      .where(eq(invoices.skipcashPaymentId, input.skipcashPaymentId))
      .limit(1);
    if (existing[0]) return { invoice: existing[0], created: false };
  }
  // Should not happen (conflict without a row) — surface loudly.
  throw new Error("createInvoiceForPayment: insert produced no row");
}

/** Fetch one invoice, scoped to the owning org (authorization guard). */
export async function getInvoiceForOrg(
  orgId: string,
  invoiceId: string,
): Promise<Invoice | null> {
  if (!isDbConfigured()) return null;
  const rows = await getDb()
    .select()
    .from(invoices)
    .where(and(eq(invoices.id, invoiceId), eq(invoices.orgId, orgId)))
    .limit(1);
  return rows[0] ?? null;
}

/** List an org's invoices, newest first (billing history). */
export async function listInvoicesForOrg(
  orgId: string,
  limit = 50,
): Promise<Invoice[]> {
  if (!isDbConfigured()) return [];
  return getDb()
    .select()
    .from(invoices)
    .where(eq(invoices.orgId, orgId))
    .orderBy(desc(invoices.issuedAt))
    .limit(limit);
}

export type InvoicePageFilter = {
  limit: number;
  offset: number;
  /** Inclusive issue-date lower bound, "yyyy-mm-dd" (UTC midnight). */
  from?: string | null;
  /** Inclusive issue-date upper bound, "yyyy-mm-dd" (UTC end of day). */
  to?: string | null;
};

/**
 * One page of an org's invoices, newest first, optionally bounded by issue
 * date — plus the total row count for the same filter so callers can render
 * pagination controls.
 */
export async function listInvoicesPageForOrg(
  orgId: string,
  filter: InvoicePageFilter,
): Promise<{ rows: Invoice[]; total: number }> {
  if (!isDbConfigured()) return { rows: [], total: 0 };
  const db = getDb();

  const conditions = [eq(invoices.orgId, orgId)];
  if (filter.from) {
    conditions.push(gte(invoices.issuedAt, new Date(`${filter.from}T00:00:00.000Z`)));
  }
  if (filter.to) {
    conditions.push(lte(invoices.issuedAt, new Date(`${filter.to}T23:59:59.999Z`)));
  }
  const where = and(...conditions);

  const [rows, countRows] = await Promise.all([
    db
      .select()
      .from(invoices)
      .where(where)
      .orderBy(desc(invoices.issuedAt))
      .limit(filter.limit)
      .offset(filter.offset),
    db.select({ count: sql<number>`count(*)::int` }).from(invoices).where(where),
  ]);
  return { rows, total: countRows[0]?.count ?? 0 };
}
