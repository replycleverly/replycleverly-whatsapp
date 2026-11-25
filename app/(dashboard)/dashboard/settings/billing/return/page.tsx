import Link from "next/link";
import { Suspense, type ReactNode } from "react";
import {
  ArrowLeft,
  CheckCircle2,
  Clock3,
  RefreshCw,
  XCircle,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { CompletedAt } from "@/components/dashboard/billing/completed-at";
import { RefreshUsageOnMount } from "@/components/dashboard/billing/refresh-usage-on-mount";
import { requireRoutePermission } from "@/lib/access/route-guard";
import { getDashboardAuthSession } from "@/lib/auth/queries";
import { qarToUsd, recordPaidPayment } from "@/lib/billing/skipcash-billing";
import { isDbConfigured } from "@/lib/db";
import { getPayment } from "@/lib/skipcash/client";
import { hasSkipCash } from "@/lib/skipcash/config";
import { isInFlight, isPaid, statusLabel } from "@/lib/skipcash/status";
import type { SkipCashPayment } from "@/lib/skipcash/types";

/**
 * Post-payment landing page — SkipCash redirects here (ReturnUrl) after the
 * customer finishes the hosted payment page.
 *
 * The redirect's query string is only a hint about which payment to look at:
 * the status shown is ALWAYS re-fetched from SkipCash via getPayment(), the
 * ultimate source of truth. When that trusted record says Paid, we also run
 * recordPaidPayment() as a reconciliation fallback, so entitlements are active
 * even if the webhook is delayed (it's idempotent — invoice-gated — so the
 * webhook racing this page is harmless).
 */

const BILLING_PATH = "/dashboard/settings/billing";

type ReturnPageProps = {
  searchParams: Promise<{ id?: string; paymentId?: string }>;
};

function ReturnSkeleton() {
  return (
    <div className="mx-auto w-full max-w-2xl space-y-4">
      <Skeleton className="h-8 w-56" />
      <Skeleton className="h-72 rounded-[20px]" />
    </div>
  );
}

function BackToBilling({ label = "Back to billing" }: { label?: string }) {
  return (
    <Button asChild variant="outline" className="w-fit rounded-[10px]">
      <Link href={BILLING_PATH}>
        <ArrowLeft className="size-4" aria-hidden />
        {label}
      </Link>
    </Button>
  );
}

/** Card shell for every outcome; keeps the states visually consistent. */
function OutcomeCard({
  icon,
  title,
  description,
  children,
}: {
  icon: React.ReactNode;
  title: string;
  description: string;
  children?: React.ReactNode;
}) {
  return (
    <Card>
      <CardHeader>
        <div className="flex items-center gap-3">
          {icon}
          <div>
            <CardTitle>{title}</CardTitle>
            <CardDescription className="mt-1">{description}</CardDescription>
          </div>
        </div>
      </CardHeader>
      {children ? (
        <CardContent className="space-y-6">{children}</CardContent>
      ) : null}
    </Card>
  );
}

function DetailRow({ label, value }: { label: string; value: ReactNode }) {
  return (
    <div className="flex items-baseline justify-between gap-4 py-1.5 text-sm">
      <dt className="shrink-0 text-muted-foreground">{label}</dt>
      <dd className="text-right font-medium tabular-nums break-all">{value}</dd>
    </div>
  );
}

/** The receipt-style details block, shown for settled outcomes. */
function PaymentDetails({ payment }: { payment: SkipCashPayment }) {
  // SkipCash settles in QAR but everything tenant-facing is USD — convert the
  // gateway's QAR figure back for display (the QAR value stays in the audit
  // columns on the invoice, never on screen).
  const isQar = (payment.currency ?? "QAR") === "QAR";
  const rows: Array<[string, ReactNode]> = [
    [
      "Amount",
      isQar
        ? `$${qarToUsd(payment.amount)}`
        : `${payment.currency} ${payment.amount}`,
    ],
    ["Status", statusLabel(payment.statusId)],
    ["Payment method", payment.cardType],
    ["Card", payment.cardNumber],
    [
      "Completed",
      payment.finishedDate && !Number.isNaN(new Date(payment.finishedDate).getTime()) ? (
        <CompletedAt iso={payment.finishedDate} />
      ) : null,
    ],
    ["Reference", payment.transactionId],
    ["Payment ID", payment.id],
  ];
  return (
    <dl className="divide-y divide-[var(--border-soft,#e5e7eb)] rounded-[14px] border border-[var(--border-soft,#e5e7eb)] px-4 py-1">
      {rows
        .filter((row): row is [string, NonNullable<ReactNode>] => Boolean(row[1]))
        .map(([label, value]) => (
          <DetailRow key={label} label={label} value={value} />
        ))}
    </dl>
  );
}

async function ReturnContent({
  searchParams,
}: {
  searchParams: ReturnPageProps["searchParams"];
}) {
  const params = await searchParams;
  // SkipCash appends the payment id to the ReturnUrl; accept both casings.
  const paymentId = (params.id ?? params.paymentId ?? "").trim();

  if (!paymentId) {
    return (
      <OutcomeCard
        icon={<Clock3 className="size-8 text-muted-foreground" aria-hidden />}
        title="No payment to show"
        description="This page is where you land after completing a payment, but no payment reference was provided."
      >
        <BackToBilling />
      </OutcomeCard>
    );
  }

  if (!hasSkipCash() || !isDbConfigured()) {
    return (
      <OutcomeCard
        icon={<Clock3 className="size-8 text-muted-foreground" aria-hidden />}
        title="Payment received"
        description="We could not look up the payment right now. Your billing page will reflect the payment shortly."
      >
        <BackToBilling />
      </OutcomeCard>
    );
  }

  const auth = await getDashboardAuthSession();
  if (!auth?.orgId) {
    return (
      <OutcomeCard
        icon={<Clock3 className="size-8 text-muted-foreground" aria-hidden />}
        title="Select a business"
        description="Select a business from the switcher to view this payment."
      />
    );
  }

  // Never trust the redirect — fetch the payment from SkipCash itself.
  const result = await getPayment(paymentId);
  const selfHref = `${BILLING_PATH}/return?id=${encodeURIComponent(paymentId)}`;

  if (!result.ok) {
    return (
      <OutcomeCard
        icon={<Clock3 className="size-8 text-muted-foreground" aria-hidden />}
        title="Checking your payment…"
        description="We could not confirm the payment status yet. If you completed the payment, it will be reflected on your billing page within a few minutes."
      >
        <div className="flex flex-wrap gap-3">
          <Button asChild className="w-fit rounded-[10px]">
            <Link href={selfHref}>
              <RefreshCw className="size-4" aria-hidden />
              Check again
            </Link>
          </Button>
          <BackToBilling />
        </div>
      </OutcomeCard>
    );
  }

  const payment = result.data;

  // Custom1 carries the paying org's id — refuse to show another org's payment.
  if (payment.custom1 !== auth.orgId) {
    return (
      <OutcomeCard
        icon={<XCircle className="size-8 text-destructive" aria-hidden />}
        title="Payment not found"
        description="This payment does not belong to the selected business."
      >
        <BackToBilling />
      </OutcomeCard>
    );
  }

  if (isPaid(payment.statusId)) {
    // Reconciliation fallback: idempotent, so racing the webhook is harmless.
    // Best-effort — the webhook (or its redelivery) completes it if this fails.
    try {
      await recordPaidPayment(payment);
    } catch (error) {
      console.error("[SkipCash] return-page reconciliation failed:", error);
    }
    return (
      <OutcomeCard
        icon={<CheckCircle2 className="size-8 text-emerald-500" aria-hidden />}
        title="Payment successful"
        description="Thank you — your payment has been confirmed by the payment gateway and your account has been updated."
      >
        {/* Busts the 60s usage cache + the client-cached layout, so the
            sidebar meter shows the NEW plan without a manual reload. */}
        <RefreshUsageOnMount />
        <PaymentDetails payment={payment} />
        <BackToBilling label="Go to billing" />
      </OutcomeCard>
    );
  }

  if (isInFlight(payment.statusId)) {
    return (
      <OutcomeCard
        icon={<Clock3 className="size-8 text-amber-500" aria-hidden />}
        title="Payment processing"
        description={`The payment gateway reports this payment as “${statusLabel(payment.statusId)}”. This usually resolves within a minute — check again shortly.`}
      >
        <div className="flex flex-wrap gap-3">
          <Button asChild className="w-fit rounded-[10px]">
            <Link href={selfHref}>
              <RefreshCw className="size-4" aria-hidden />
              Check again
            </Link>
          </Button>
          <BackToBilling />
        </div>
      </OutcomeCard>
    );
  }

  // Terminal, refund-related, or unknown — show the trusted status plainly.
  return (
    <OutcomeCard
      icon={<XCircle className="size-8 text-destructive" aria-hidden />}
      title="Payment not completed"
      description={`The payment gateway reports this payment as “${statusLabel(payment.statusId)}”. You have not been charged for an incomplete payment — you can try again from the billing page.`}
    >
      <PaymentDetails payment={payment} />
      <BackToBilling label="Try again from billing" />
    </OutcomeCard>
  );
}

export default async function BillingReturnPage({
  searchParams,
}: ReturnPageProps) {
  await requireRoutePermission(BILLING_PATH);

  return (
    <div className="mx-auto flex w-full max-w-2xl flex-col gap-6">
      <div>
        <h1 className="font-display text-2xl font-extrabold tracking-tight text-foreground md:text-3xl">
          Payment status
        </h1>
        <p className="mt-2 text-sm text-muted-foreground">
          Verified directly with the payment gateway.
        </p>
      </div>
      <Suspense fallback={<ReturnSkeleton />}>
        <ReturnContent searchParams={searchParams} />
      </Suspense>
    </div>
  );
}
