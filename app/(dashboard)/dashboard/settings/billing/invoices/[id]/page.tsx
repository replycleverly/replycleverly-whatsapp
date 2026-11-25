import Link from "next/link";
import { redirect } from "next/navigation";
import { ArrowLeft, FileQuestion } from "lucide-react";

import { getDashboardAuthSession } from "@/lib/auth/queries";
import { getInvoiceForOrg } from "@/lib/billing/invoices";
import type { InvoiceLineItem } from "@/lib/db/schema";
import { requireRoutePermission } from "@/lib/access/route-guard";
import { InvoicePrintButton } from "@/components/dashboard/billing/invoice-print-button";

/** Issuer details shown on every invoice. */
const ISSUER = {
  name: "ReplyCleverly",
  line1: "ReplyCleverly",
  email: "info@replycleverly.com",
  site: "www.replycleverly.com",
} as const;

function formatMoney(amount: string | null, currency: string): string {
  const n = Number(amount ?? 0);
  const safe = Number.isFinite(n) ? n : 0;
  try {
    return new Intl.NumberFormat("en-US", { style: "currency", currency }).format(safe);
  } catch {
    // Unknown currency code — fall back to a plain 2dp amount.
    return `${safe.toFixed(2)} ${currency}`;
  }
}

function formatDate(value: Date | string | null): string {
  if (!value) return "—";
  const d = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleDateString("en-US", { year: "numeric", month: "short", day: "numeric" });
}

/**
 * Shown when the requested invoice doesn't exist or belongs to another
 * organization. Kept intentionally vague (no "belongs to someone else"
 * leak) and styled with theme tokens so it honours light/dark mode.
 */
function InvoiceNotFound() {
  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-6">
      <div className="print:hidden">
        <Link
          href="/dashboard/settings/billing/invoices"
          className="inline-flex items-center gap-2 text-sm text-muted-foreground transition hover:text-foreground"
        >
          <ArrowLeft className="size-4" aria-hidden />
          Back to invoices
        </Link>
      </div>

      <div className="flex flex-col items-center gap-4 rounded-2xl border border-border bg-card px-6 py-16 text-center text-foreground shadow-sm">
        <div className="flex size-14 items-center justify-center rounded-full bg-muted text-muted-foreground">
          <FileQuestion className="size-7" aria-hidden />
        </div>
        <div className="space-y-1">
          <h1 className="text-lg font-semibold">Invoice not found</h1>
          <p className="mx-auto max-w-md text-sm text-muted-foreground">
            We couldn&apos;t find this invoice. It may have been removed, or the
            link might be incorrect. Check your invoice list and try again.
          </p>
        </div>
        <Link
          href="/dashboard/settings/billing/invoices"
          className="mt-2 inline-flex items-center gap-2 rounded-lg bg-primary px-4 py-2 text-sm font-medium text-primary-foreground transition hover:opacity-90"
        >
          View your invoices
        </Link>
      </div>
    </div>
  );
}

export default async function InvoicePage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  await requireRoutePermission("/dashboard/settings/billing/invoices");

  const auth = await getDashboardAuthSession();
  if (!auth) redirect("/auth/login");
  if (!auth.orgId) return <InvoiceNotFound />;

  const { id } = await params;
  const invoice = await getInvoiceForOrg(auth.orgId, id);
  if (!invoice) return <InvoiceNotFound />;

  const lineItems = (invoice.lineItems ?? []) as InvoiceLineItem[];
  const currency = invoice.currency ?? "USD";
  const hasPeriod = invoice.periodStart || invoice.periodEnd;

  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-6">
      {/* Toolbar — not printed */}
      <div className="flex items-center justify-between print:hidden">
        <Link
          href="/dashboard/settings/billing/invoices"
          className="inline-flex items-center gap-2 text-sm text-muted-foreground transition hover:text-foreground"
        >
          <ArrowLeft className="size-4" aria-hidden />
          Back to invoices
        </Link>
        <InvoicePrintButton />
      </div>

      {/* Invoice sheet */}
      <div className="rounded-2xl border border-border bg-card p-5 text-foreground shadow-sm print:border-0 print:shadow-none sm:p-8">
        {/* Header */}
        <div className="flex flex-col gap-6 border-b border-border pb-6 sm:flex-row sm:items-start sm:justify-between">
          <div>
            <div className="text-lg font-semibold">{ISSUER.name}</div>
            <div className="mt-1 text-sm text-muted-foreground">{ISSUER.email}</div>
            <div className="text-sm text-muted-foreground">{ISSUER.site}</div>
          </div>
          <div className="sm:text-right">
            <div className="text-2xl font-bold tracking-tight">Invoice</div>
            <div className="mt-1 font-mono text-sm text-muted-foreground">
              {invoice.publicInvoiceNumber}
            </div>
            <div className="mt-2 inline-flex items-center rounded-full bg-emerald-100 px-2.5 py-0.5 text-xs font-medium text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300">
              {invoice.status}
            </div>
          </div>
        </div>

        {/* Bill-to + meta */}
        <div className="grid grid-cols-1 gap-6 py-6 sm:grid-cols-2">
          <div>
            <div className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
              Billed to
            </div>
            <div className="mt-2 text-sm">
              {invoice.billTo?.organization && (
                <div className="font-medium">{invoice.billTo.organization}</div>
              )}
              {invoice.billTo?.name && <div>{invoice.billTo.name}</div>}
              {invoice.billTo?.address1 && <div>{invoice.billTo.address1}</div>}
              {invoice.billTo?.address2 && <div>{invoice.billTo.address2}</div>}
              {(invoice.billTo?.city ||
                invoice.billTo?.state ||
                invoice.billTo?.postalCode) && (
                <div>
                  {[invoice.billTo.city, invoice.billTo.state, invoice.billTo.postalCode]
                    .filter(Boolean)
                    .join(", ")}
                </div>
              )}
              {invoice.billTo?.country && <div>{invoice.billTo.country}</div>}
              {invoice.billTo?.email && (
                <div className="text-muted-foreground">{invoice.billTo.email}</div>
              )}
              {!invoice.billTo?.organization &&
                !invoice.billTo?.name &&
                !invoice.billTo?.address1 &&
                !invoice.billTo?.email && (
                  <div className="text-muted-foreground">—</div>
                )}
            </div>
          </div>
          {/*
            Dates only. The opaque identifiers (reference, payment id) sit in
            the footer instead — side by side with a label here they squeeze
            the label column until it wraps.
          */}
          <div className="sm:text-right">
            <dl className="space-y-1 text-sm">
              <div className="flex justify-between sm:justify-end sm:gap-6">
                <dt className="text-muted-foreground">Issued</dt>
                <dd className="whitespace-nowrap">{formatDate(invoice.issuedAt)}</dd>
              </div>
              {hasPeriod && (
                <div className="flex justify-between sm:justify-end sm:gap-6">
                  <dt className="whitespace-nowrap text-muted-foreground">
                    Service period
                  </dt>
                  <dd className="whitespace-nowrap">
                    {formatDate(invoice.periodStart)} – {formatDate(invoice.periodEnd)}
                  </dd>
                </div>
              )}
            </dl>
          </div>
        </div>

        {/* Line items */}
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-border text-left text-xs uppercase tracking-wide text-muted-foreground">
                <th className="py-2 pr-4 font-medium">Description</th>
                <th className="py-2 px-4 text-right font-medium">Qty</th>
                <th className="py-2 px-4 text-right font-medium">Unit</th>
                <th className="py-2 pl-4 text-right font-medium">Amount</th>
              </tr>
            </thead>
            <tbody>
              {lineItems.map((item, i) => (
                <tr key={i} className="border-b border-border/60">
                  <td className="py-3 pr-4">{item.description}</td>
                  <td className="py-3 px-4 text-right">{item.quantity}</td>
                  <td className="py-3 px-4 text-right">
                    {formatMoney(item.unitAmount, currency)}
                  </td>
                  <td className="py-3 pl-4 text-right">
                    {formatMoney(item.amount, currency)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        {/* Totals */}
        <div className="mt-6 flex justify-end">
          <dl className="w-full max-w-xs space-y-2 text-sm">
            <div className="flex justify-between">
              <dt className="text-muted-foreground">Subtotal</dt>
              <dd>{formatMoney(invoice.subtotal, currency)}</dd>
            </div>
            {Number(invoice.discount ?? 0) > 0 && (
              <div className="flex justify-between gap-4">
                <dt className="text-muted-foreground">
                  Discount
                  {invoice.couponCode && (
                    <span className="ml-1">
                      — coupon{" "}
                      <span className="font-mono">{invoice.couponCode}</span>
                      {invoice.couponDiscount
                        ? ` (${invoice.couponDiscount})`
                        : ""}
                    </span>
                  )}
                </dt>
                <dd className="whitespace-nowrap">
                  −{formatMoney(invoice.discount, currency)}
                </dd>
              </div>
            )}
            <div className="flex justify-between border-t border-border pt-2 text-base font-semibold">
              <dt>Total paid</dt>
              <dd>{formatMoney(invoice.total, currency)}</dd>
            </div>
          </dl>
        </div>

        {/* Payment details — method plus the identifiers support asks for. */}
        {(invoice.cardBrand ||
          invoice.cardLast4 ||
          invoice.transactionId ||
          invoice.skipcashPaymentId) && (
          <dl className="mt-6 grid gap-x-8 gap-y-4 border-t border-border pt-4 sm:grid-cols-2">
            {(invoice.cardBrand || invoice.cardLast4) && (
              <div>
                <dt className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
                  Payment method
                </dt>
                <dd className="mt-1 text-sm">
                  {invoice.cardBrand ?? "Card"}
                  {invoice.cardLast4 ? ` ending ${invoice.cardLast4}` : ""}
                </dd>
              </div>
            )}
            {invoice.transactionId && (
              <div>
                <dt className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
                  Reference
                </dt>
                <dd className="mt-1 break-all font-mono text-xs">
                  {invoice.transactionId}
                </dd>
              </div>
            )}
            {invoice.skipcashPaymentId && (
              <div>
                <dt className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
                  Payment ID
                </dt>
                <dd className="mt-1 break-all font-mono text-xs">
                  {invoice.skipcashPaymentId}
                </dd>
              </div>
            )}
          </dl>
        )}

        <div className="mt-8 text-center text-xs text-muted-foreground">
          Thank you for your business.
        </div>
      </div>
    </div>
  );
}
