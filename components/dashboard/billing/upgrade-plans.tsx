"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import {
  ArrowDown,
  ArrowUp,
  Check,
  Loader2,
  Mail,
  TicketPercent,
} from "lucide-react";
import { toast } from "sonner";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { CouponInput } from "@/components/dashboard/billing/coupon-input";

/** A plan staff offered to this org: accent border + tint so it stands out
 *  from the standard plans (the current plan keeps its solid fill). */
const OFFERED_TILE_CLASS =
  "border-[var(--accent)] bg-[var(--accent-soft)] ring-2 ring-[var(--accent-border)] hover:bg-[var(--accent-soft)]";

const PLAN_TILE_CLASS =
  "h-auto min-h-[84px] w-full justify-start gap-4 whitespace-normal rounded-xl px-5 py-4 text-left sm:w-auto sm:min-w-[200px]";

/** A pricing_plans.id — a standard plan or a custom one offered to this org. */
type PaidPlan = string;
type Interval = "monthly" | "yearly";

const ENTERPRISE_CONTACT =
  "mailto:sales@replycleverly.com?subject=Enterprise%20plan%20enquiry";

/** Plan details + pricing, loaded server-side, used to render the details dialog. */
export type UpgradePlanDetails = {
  id: PaidPlan;
  name: string;
  slogan: string | null;
  /** Shown only to this org because staff offered it (a custom plan). */
  offered: boolean;
  /** Feature bullets for the details dialog, from pricing_plans_with_features. */
  features: string[];
  /** Null when the plan isn't priced for that interval yet. */
  monthlyPrice: number | null;
  yearlyPrice: number | null;
};

/** A plan (and coupon) chosen before sign-in, e.g. on the marketing website. */
export type InitialPlanSelection = {
  plan: string;
  interval: Interval;
  coupon: string | null;
};

type UpgradePlansProps = {
  /** The org's current plan id (lowercased), used to mark the active tier. */
  currentPlanId: string;
  /** Plans this org may buy (public plans + its offers), cheapest first. */
  plans: UpgradePlanDetails[];
  /** Opens this plan's checkout dialog on arrival, with the coupon applied. */
  initialSelection?: InitialPlanSelection | null;
};

function formatPrice(amount: number | null, interval: Interval): string {
  if (amount === null) return "Contact support";
  if (amount === 0) return "Free";
  const suffix = interval === "yearly" ? "/14mo" : "/mo";
  return `$${amount.toLocaleString()}${suffix}`;
}

/**
 * Self-serve plan controls for the Billing page. Renders a monthly/yearly
 * toggle plus a card per paid plan showing its price; clicking a plan opens a
 * details dialog (perks + price) with its own "Continue to checkout" button,
 * rather than starting checkout immediately. Checkout itself POSTs to
 * `/api/billing/checkout` and redirects to the SkipCash hosted payment page.
 * Enterprise routes to a contact-sales mailto.
 */
export function UpgradePlans({
  currentPlanId,
  plans,
  initialSelection,
}: UpgradePlansProps) {
  // The list arrives cheapest-first, so position is the tier order. A current
  // plan that isn't in it (free, or a custom plan) counts as below every plan.
  const planIndex = (id: string): number => plans.findIndex((p) => p.id === id);
  const isUpgradeFrom = (plan: PaidPlan): boolean =>
    planIndex(plan) > planIndex(currentPlanId);

  const router = useRouter();
  // Honour the pre-chosen plan only when this org may actually buy it now.
  const preselected =
    initialSelection &&
    plans.some((p) => p.id === initialSelection.plan) &&
    initialSelection.plan !== currentPlanId
      ? initialSelection
      : null;
  const [interval, setInterval] = useState<Interval>(
    preselected?.interval ?? "monthly",
  );
  const [dialogPlan, setDialogPlan] = useState<PaidPlan | null>(
    preselected?.plan ?? null,
  );
  const [prefillCoupon, setPrefillCoupon] = useState<string | null>(
    preselected?.coupon ?? null,
  );
  const [pending, setPending] = useState<PaidPlan | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [couponCode, setCouponCode] = useState<string | null>(null);

  // Coupons discount the first payment of a NEW subscription only, so the
  // input is offered only while the org isn't on a paid plan — plan changes
  // (upgrades/downgrades) are rejected server-side anyway.
  const isNewSubscription = planIndex(currentPlanId) === -1;

  const planName = (id: PaidPlan): string =>
    plans.find((p) => p.id === id)?.name ?? id;

  async function startCheckout(plan: PaidPlan) {
    setPending(plan);
    setError(null);
    try {
      const response = await fetch("/api/billing/checkout", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          plan,
          interval,
          ...(couponCode ? { couponCode } : {}),
        }),
      });
      const data = (await response.json()) as {
        url?: string;
        upgraded?: boolean;
        /** USD top-up actually charged, e.g. "41.67". "0.00" on a last-day upgrade. */
        charged?: string;
        scheduled?: boolean;
        effectiveDate?: string;
        error?: string;
      };
      // On every redirect path, deliberately KEEP `pending` set — the browser
      // can take 10s+ to load the payment host's page, and clearing the
      // spinner before navigation completes makes checkout look dead.
      if (data.url) {
        window.location.assign(data.url);
        return;
      }
      if (data.upgraded) {
        // Charged against the card on file, so no redirect ever happens — this
        // toast is the ONLY confirmation the user gets. Refresh rather than
        // reload: a reload would discard the toast before it could be read,
        // and the checkout route has already dropped the usage cache, so
        // re-rendering is enough to move the plan card and sidebar meter.
        setDialogPlan(null);
        setPending(null);
        const charged = Number(data.charged ?? 0);
        toast.success(`You're now on ${planName(plan)}`, {
          description:
            Number.isFinite(charged) && charged > 0
              ? `$${charged.toFixed(2)} was charged to your card on file for the rest of this billing period. Your new limits are available right away.`
              : "Nothing was charged today — your new limits are available right away.",
          duration: 10_000,
          closeButton: true,
        });
        router.refresh();
        return;
      }
      if (data.scheduled) {
        // Nothing visible changes server-side until the renewal, so a page
        // reload reads as "nothing happened" — confirm with a toast instead.
        setDialogPlan(null);
        setPending(null);
        const effective = data.effectiveDate
          ? new Date(`${data.effectiveDate}T00:00:00Z`).toLocaleDateString(
              "en-US",
              {
                year: "numeric",
                month: "long",
                day: "numeric",
                timeZone: "UTC",
              },
            )
          : "your next renewal date";
        toast.success("Your downgrade request has been received", {
          description: `You'll keep your current plan and all its features until ${effective}, then switch to ${planName(plan)}. Nothing is charged today.`,
          duration: 10000,
        });
        return;
      }
      setError(data.error ?? "Could not start checkout. Please try again.");
    } catch {
      setError("Could not start checkout. Please try again.");
    }
    setPending(null);
  }

  const activeDialogPlan = plans.find((p) => p.id === dialogPlan) ?? null;
  const activeDialogPrice = activeDialogPlan
    ? interval === "monthly"
      ? activeDialogPlan.monthlyPrice
      : activeDialogPlan.yearlyPrice
    : null;

  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-center gap-2">
        <span className="text-sm text-muted-foreground">Billing</span>
        <div className="inline-flex rounded-[10px] border border-border p-0.5">
          {(["monthly", "yearly"] as Interval[]).map((value) => (
            <button
              key={value}
              type="button"
              onClick={() => setInterval(value)}
              className={`rounded-[8px] px-3 py-1 text-sm font-medium transition-colors ${
                interval === value
                  ? "bg-[var(--accent)] text-white"
                  : "text-muted-foreground hover:text-foreground"
              }`}
            >
              {value === "monthly" ? "Monthly" : "Yearly"}
            </button>
          ))}
        </div>
      </div>

      <div className="flex flex-wrap items-stretch gap-3">
        {plans.map((details) => {
          const plan = details.id;
          const isCurrent = currentPlanId === plan;
          const amount =
            interval === "monthly" ? details.monthlyPrice : details.yearlyPrice;
          // An offered plan is sold on the interval staff set up only.
          const unavailable = details.offered && amount === null;
          const highlighted = details.offered && !isCurrent && !unavailable;
          // Current plan = filled, non-clickable chip; the other plans are
          // outline actions — solid accent is reserved for "yours", so the
          // available switches don't read as selected.
          return (
            <Button
              key={plan}
              type="button"
              variant={isCurrent ? "default" : "outline"}
              disabled={isCurrent || unavailable}
              onClick={() => {
                setError(null);
                setDialogPlan(plan);
              }}
              className={`relative ${
                isCurrent
                  ? `${PLAN_TILE_CLASS} disabled:opacity-100`
                  : highlighted
                    ? `${PLAN_TILE_CLASS} ${OFFERED_TILE_CLASS}`
                    : PLAN_TILE_CLASS
              }`}
            >
              {details.offered && !isCurrent ? (
                <Badge
                  className="absolute -top-2.5 right-3 shadow-sm"
                  aria-label="Offered to your organization"
                >
                  Offered to you
                </Badge>
              ) : null}
              {isCurrent ? (
                <Check className="size-6 shrink-0" aria-hidden />
              ) : isUpgradeFrom(plan) ? (
                <ArrowUp className="size-6 shrink-0" aria-hidden />
              ) : (
                <ArrowDown className="size-6 shrink-0" aria-hidden />
              )}
              <span className="flex flex-col gap-0.5">
                <span className="text-base font-semibold leading-tight">
                  {details.name}
                </span>
                <span className="text-sm font-normal opacity-80">
                  {unavailable
                    ? `Offered ${interval === "monthly" ? "yearly" : "monthly"} only`
                    : formatPrice(amount, interval)}
                  {isCurrent ? " · Current" : ""}
                </span>
              </span>
            </Button>
          );
        })}
        <Button asChild variant="outline" className={PLAN_TILE_CLASS}>
          <a href={ENTERPRISE_CONTACT}>
            <Mail className="size-6 shrink-0" aria-hidden />
            <span className="flex flex-col gap-0.5">
              <span className="text-base font-semibold leading-tight">
                Enterprise
              </span>
              <span className="text-sm font-normal opacity-80">
                Contact sales
              </span>
            </span>
          </a>
        </Button>
      </div>

      {error ? <p className="text-sm text-destructive">{error}</p> : null}

      <Dialog
        open={dialogPlan !== null}
        onOpenChange={(open) => {
          if (!open) {
            setDialogPlan(null);
            // The applied coupon was previewed against this dialog's plan —
            // don't let it silently carry over to a different one.
            setCouponCode(null);
            setPrefillCoupon(null);
          }
        }}
      >
        <DialogContent>
          {activeDialogPlan ? (
            <>
              <DialogHeader>
                <DialogTitle className="flex items-baseline gap-2">
                  <span>{activeDialogPlan.name}</span>
                  <span className="text-base font-normal text-muted-foreground">
                    {formatPrice(activeDialogPrice, interval)}
                  </span>
                </DialogTitle>
                {activeDialogPlan.slogan ? (
                  <DialogDescription>
                    {activeDialogPlan.slogan}
                  </DialogDescription>
                ) : null}
              </DialogHeader>

              {activeDialogPlan.features.length > 0 ? (
                <ul className="grid gap-1.5 sm:grid-cols-2">
                  {activeDialogPlan.features.map((f) => (
                    <li
                      key={f}
                      className="flex items-start gap-2 text-sm text-content-medium"
                    >
                      <Check
                        className="mt-0.5 size-4 shrink-0 text-[var(--accent)]"
                        aria-hidden
                      />
                      <span>{f}</span>
                    </li>
                  ))}
                </ul>
              ) : null}

              {isNewSubscription ? (
                <CouponInput
                  key={`${activeDialogPlan.id}-${interval}`}
                  purchase={{
                    type: "plan",
                    plan: activeDialogPlan.id,
                    interval,
                  }}
                  onApplied={setCouponCode}
                  initialCode={prefillCoupon}
                  disabled={pending !== null}
                />
              ) : prefillCoupon ? (
                // A code carried over from the website can't be used on a plan
                // change: coupons discount the first payment of a new
                // subscription only. Say so instead of silently dropping it.
                <p
                  role="status"
                  className="flex items-start gap-2 rounded-[10px] border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900 dark:border-amber-900 dark:bg-amber-950 dark:text-amber-200"
                >
                  <TicketPercent className="mt-0.5 size-4 shrink-0" aria-hidden />
                  <span>
                    {`Coupon ${prefillCoupon} wasn't applied: coupons only discount the first payment of a new subscription, and your business is already on a paid plan.`}
                  </span>
                </p>
              ) : null}

              {/* Checkout runs from inside this dialog, so the failure has to
                  render here too — the page-level message below is hidden
                  behind the modal overlay. */}
              {error ? (
                <p
                  role="alert"
                  className="rounded-[10px] border border-destructive/30 bg-destructive/10 px-3 py-2 text-sm text-destructive"
                >
                  {error}
                </p>
              ) : null}

              <DialogFooter>
                <Button
                  type="button"
                  disabled={pending !== null}
                  onClick={() => startCheckout(activeDialogPlan.id)}
                  className="rounded-[10px]"
                >
                  {pending === activeDialogPlan.id ? (
                    <>
                      <Loader2 className="size-4 animate-spin" aria-hidden />
                      Opening secure payment page…
                    </>
                  ) : (
                    <>
                      {isUpgradeFrom(activeDialogPlan.id) ? (
                        <ArrowUp className="size-4" aria-hidden />
                      ) : (
                        <ArrowDown className="size-4" aria-hidden />
                      )}
                      Continue to checkout
                    </>
                  )}
                </Button>
              </DialogFooter>
            </>
          ) : null}
        </DialogContent>
      </Dialog>
    </div>
  );
}
