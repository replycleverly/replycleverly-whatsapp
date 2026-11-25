"use client";

import { useState } from "react";
import {
  Building2,
  CalendarX,
  Eye,
  GraduationCap,
  Loader2,
  Sparkles,
  X,
} from "lucide-react";
import { toast } from "sonner";

import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { cn } from "@/lib/utils";

type CreditPack = "1k" | "3k" | "8k";

type AddonRequest =
  | { type: "credits"; pack: CreditPack }
  | { type: "extra_business"; quantity: number }
  | { type: "onboarding" };

type WhitelabelStatus = "included" | "active" | "inactive";

/** Shared free-plan notice for add-on sections. */
function RequiresPaidPlanNote() {
  return (
    <p className="rounded-[10px] border border-dashed border-border bg-surface-hover/40 px-4 py-3 text-sm text-muted-foreground">
      Add-ons require an active paid plan. Subscribe to a plan below to unlock
      them.
    </p>
  );
}

/** POST an add-on purchase and redirect to the SkipCash hosted page. */
async function requestAddonCheckout(
  payload: AddonRequest,
): Promise<string | null> {
  const response = await fetch("/api/billing/addon", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  const data = (await response.json()) as { url?: string; error?: string };
  if (data.url) {
    // Keep the caller's spinner set — the payment host's page can take 10s+
    // to load, and clearing it before navigation completes looks dead.
    window.location.assign(data.url);
    return null;
  }
  return data.error ?? "Could not start checkout. Please try again.";
}

type BoosterAddonsProps = {
  /** The org's active booster tier ("1k" | "3k" | "8k"), or null for none. */
  currentBoosterTier: string | null;
  /**
   * "included" = Scale/Enterprise plan already has it (no purchase button);
   * "active" = purchased as an add-on; "inactive" = purchasable.
   */
  whitelabelStatus: WhitelabelStatus;
  /**
   * False for orgs on the Free plan — add-ons require an active paid plan
   * (enforced server-side too; this only disables the buttons so a Free-plan
   * org doesn't hit a rejected checkout). Cancelling something already active
   * stays available regardless.
   */
  isSubscribed: boolean;
  /**
   * Tiers to render, in order — derived from which credits_* rows are active
   * in the DB, so deactivating a tier there hides its button here too.
   */
  creditPackTiers: CreditPack[];
  /** Display label per tier (e.g. "1,000 credits"), from the DB. */
  creditPackLabels: Record<CreditPack, string>;
  /** Live prices from `addon_pricing` (e.g. "$20/mo"), keyed by credit pack tier. */
  creditPackPrices: Record<CreditPack, string>;
  /** Display label for the whitelabel add-on, from the DB. */
  whitelabelLabel: string;
  /** Live price for the whitelabel add-on, e.g. "$25/mo". */
  whitelabelPrice: string;
};

type BoosterPendingKey =
  | "credits:1k"
  | "credits:3k"
  | "credits:8k"
  | "cancel_booster"
  | "whitelabel"
  | "cancel_whitelabel";

/**
 * Booster purchase controls for the Billing page: the recurring AI credit
 * booster tiers (one active at a time — picking a tier while another is
 * active is rejected server-side; cancel first) plus the org-level whitelabel
 * add-on (included automatically on Scale/Enterprise). Labels, prices, and
 * credit amounts come from `addon_pricing` via the server. Purchases POST to
 * `/api/billing/addon` (or `/api/billing/branding-checkout` for whitelabel)
 * and redirect to the SkipCash-hosted payment page.
 */
/** Cancel controls: a red-tinted outline. `ghost`/`outline` hover to `bg-accent`
 *  (the solid brand blue in this theme), which left red text on blue. */
const BOOSTER_TILE_CLASS =
  "h-auto min-h-[84px] w-full justify-start gap-4 whitespace-normal rounded-xl px-5 py-4 text-left sm:w-auto sm:min-w-[230px]";

const CANCEL_BUTTON_CLASS =
  "rounded-[10px] border-destructive/30 text-destructive hover:border-destructive/50 hover:bg-destructive/10 hover:text-destructive dark:hover:bg-destructive/20";

export function BoosterAddons({
  currentBoosterTier,
  whitelabelStatus,
  isSubscribed,
  creditPackTiers,
  creditPackLabels,
  creditPackPrices,
  whitelabelLabel,
  whitelabelPrice,
}: BoosterAddonsProps) {
  const [pending, setPending] = useState<BoosterPendingKey | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [boosterTier, setBoosterTier] = useState(currentBoosterTier);
  const [whitelabel, setWhitelabel] = useState(whitelabelStatus);

  async function startCheckout(key: BoosterPendingKey, pack: CreditPack) {
    setPending(key);
    setError(null);
    try {
      const failure = await requestAddonCheckout({ type: "credits", pack });
      if (failure === null) return;
      setError(failure);
    } catch {
      setError("Could not start checkout. Please try again.");
    }
    setPending(null);
  }

  async function cancelBooster() {
    setPending("cancel_booster");
    setError(null);
    try {
      const response = await fetch("/api/billing/addon/cancel", {
        method: "POST",
      });
      const data = (await response.json()) as {
        cancelled?: boolean;
        error?: string;
      };
      if (data.cancelled) {
        setBoosterTier(null);
        return;
      }
      setError(data.error ?? "Could not cancel the booster. Please try again.");
    } catch {
      setError("Could not cancel the booster. Please try again.");
    } finally {
      setPending(null);
    }
  }

  async function startWhitelabelCheckout() {
    setPending("whitelabel");
    setError(null);
    try {
      const response = await fetch("/api/billing/branding-checkout", {
        method: "POST",
      });
      const data = (await response.json()) as { url?: string; error?: string };
      if (data.url) {
        // Keep `pending` set while the browser loads the payment page.
        window.location.assign(data.url);
        return;
      }
      setError(data.error ?? "Could not start checkout. Please try again.");
    } catch {
      setError("Could not start checkout. Please try again.");
    }
    setPending(null);
  }

  async function cancelWhitelabel() {
    setPending("cancel_whitelabel");
    setError(null);
    try {
      const response = await fetch("/api/billing/branding-checkout/cancel", {
        method: "POST",
      });
      const data = (await response.json()) as {
        cancelled?: boolean;
        error?: string;
      };
      if (data.cancelled) {
        setWhitelabel("inactive");
        return;
      }
      setError(data.error ?? "Could not cancel whitelabel. Please try again.");
    } catch {
      setError("Could not cancel whitelabel. Please try again.");
    } finally {
      setPending(null);
    }
  }

  return (
    <div className="flex flex-col gap-7">
      {!isSubscribed ? <RequiresPaidPlanNote /> : null}

      {/* AI credit booster */}
      <div className="flex flex-col gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <Sparkles className="size-4 text-[var(--accent)]" aria-hidden />
          <span className="text-sm font-medium text-foreground">
            AI credit booster
          </span>
          <span className="text-sm text-muted-foreground">
            Monthly. Renews and re-adds credits to your shared pool.
          </span>
          {boosterTier ? (
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={pending !== null}
              onClick={cancelBooster}
              className={cn("ml-auto", CANCEL_BUTTON_CLASS)}
            >
              {pending === "cancel_booster" ? (
                <Loader2 className="size-4 animate-spin" aria-hidden />
              ) : (
                <X className="size-4" aria-hidden />
              )}
              Cancel booster
            </Button>
          ) : null}
        </div>
        <div className="flex flex-wrap items-stretch gap-3">
          {creditPackTiers.map((pack) => {
            const key = `credits:${pack}` as BoosterPendingKey;
            const isActive = boosterTier === pack;
            return (
              <Button
                key={pack}
                type="button"
                variant={isActive ? "default" : "outline"}
                disabled={
                  pending !== null ||
                  !isSubscribed ||
                  (boosterTier !== null && !isActive)
                }
                onClick={() => startCheckout(key, pack)}
                className={BOOSTER_TILE_CLASS}
              >
                {pending === key ? (
                  <Loader2 className="size-6 shrink-0 animate-spin" aria-hidden />
                ) : (
                  <Sparkles className="size-6 shrink-0" aria-hidden />
                )}
                <span className="flex flex-col gap-0.5">
                  <span className="text-base font-semibold leading-tight">
                    {creditPackLabels[pack]}
                  </span>
                  <span className="text-sm font-normal opacity-80">
                    {isActive
                      ? `${creditPackPrices[pack]} · Active`
                      : creditPackPrices[pack]}
                  </span>
                </span>
              </Button>
            );
          })}
        </div>
      </div>

      {/* Whitelabel — org-level */}
      <div className="flex flex-col gap-3">
        <div className="flex items-center gap-2">
          <Eye className="size-4 text-[var(--accent)]" aria-hidden />
          <span className="text-sm font-medium text-foreground">
            Whitelabel
          </span>
          <span className="text-sm text-muted-foreground">
            Removes &quot;Powered by ReplyCleverly&quot; org-wide.
          </span>
        </div>
        <div className="flex flex-wrap items-stretch gap-3">
          {whitelabel === "included" ? (
            <span className="rounded-[10px] border border-border bg-surface-hover/60 px-3 py-2 text-sm font-medium text-foreground">
              Included in your plan
            </span>
          ) : whitelabel === "active" ? (
            <>
              <span className="rounded-[10px] border border-border bg-surface-hover/60 px-3 py-2 text-sm font-medium text-foreground">
                {`Active — ${whitelabelPrice}`}
              </span>
              <Button
                type="button"
                variant="outline"
                disabled={pending !== null}
                onClick={cancelWhitelabel}
                className={CANCEL_BUTTON_CLASS}
              >
                {pending === "cancel_whitelabel" ? (
                  <Loader2 className="size-4 animate-spin" aria-hidden />
                ) : (
                  <X className="size-4" aria-hidden />
                )}
                Cancel whitelabel
              </Button>
            </>
          ) : (
            <Button
              type="button"
              variant="outline"
              disabled={pending !== null || !isSubscribed}
              onClick={startWhitelabelCheckout}
              className={BOOSTER_TILE_CLASS}
            >
              {pending === "whitelabel" ? (
                <Loader2 className="size-6 shrink-0 animate-spin" aria-hidden />
              ) : (
                <Eye className="size-6 shrink-0" aria-hidden />
              )}
              <span className="flex flex-col gap-0.5">
                <span className="text-base font-semibold leading-tight">
                  {`Enable ${whitelabelLabel}`}
                </span>
                <span className="text-sm font-normal opacity-80">
                  {whitelabelPrice}
                </span>
              </span>
            </Button>
          )}
        </div>
      </div>

      {error ? <p className="text-sm text-destructive">{error}</p> : null}
    </div>
  );
}

const EXTRA_BUSINESS_MAX_QTY = 10;

/** `ends_at`/`next_charge_at` are DATE columns — read as UTC, or they shift a day. */
function formatPeriodDate(isoDate: string | null): string | null {
  if (!isoDate) return null;
  const parsed = new Date(`${isoDate}T00:00:00Z`);
  if (Number.isNaN(parsed.getTime())) return null;
  return parsed.toLocaleDateString("en-US", {
    year: "numeric",
    month: "long",
    day: "numeric",
    timeZone: "UTC",
  });
}

function formatRecurringAmount(amount: string, currency: string): string | null {
  const value = Number(amount);
  if (!Number.isFinite(value) || value <= 0) return null;
  try {
    return `${new Intl.NumberFormat("en-US", {
      style: "currency",
      currency,
      maximumFractionDigits: Number.isInteger(value) ? 0 : 2,
    }).format(value)}/mo`;
  } catch {
    return `${value} ${currency}/mo`;
  }
}

/** One purchased batch — mirrors ExtraBusinessSubscriptionSummary server-side. */
export type ExtraBusinessSubscriptionItem = {
  id: string;
  quantity: number;
  endsAt: string;
  nextChargeAt: string | null;
  cancelAtPeriodEnd: boolean;
  amount: string;
  currency: string;
};

/**
 * One active purchase, with its own cancel control. Cancellation is always at
 * period end, so this row flips to a scheduled notice rather than disappearing
 * — the businesses stay usable until `endsAt`.
 */
function ExtraBusinessSubscriptionRow({
  subscription,
  canManage,
}: {
  subscription: ExtraBusinessSubscriptionItem;
  canManage: boolean;
}) {
  const [scheduled, setScheduled] = useState(subscription.cancelAtPeriodEnd);
  const [open, setOpen] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const { quantity } = subscription;
  const countText = `${quantity} business${quantity === 1 ? "" : "es"}`;
  // Copy below refers back to the batch — singular reads wrong as "them".
  const pronoun = quantity === 1 ? "it" : "them";
  const priceText = formatRecurringAmount(
    subscription.amount,
    subscription.currency,
  );
  const endsText = formatPeriodDate(subscription.endsAt);
  const renewsText = formatPeriodDate(subscription.nextChargeAt);

  async function cancel() {
    setPending(true);
    setError(null);
    try {
      const response = await fetch("/api/billing/extra-business/cancel", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ subscriptionRowId: subscription.id }),
      });
      const data = (await response.json()) as {
        cancelled?: string;
        accessUntil?: string | null;
        error?: string;
      };
      if (data.cancelled === "at_period_end") {
        setScheduled(true);
        setOpen(false);
        const until = formatPeriodDate(data.accessUntil ?? subscription.endsAt);
        toast.success("Cancellation scheduled", {
          description: `You keep ${countText} until ${
            until ?? "the end of this billing period"
          }, and won't be charged for ${pronoun} again.`,
          duration: 10000,
        });
        return;
      }
      setError(data.error ?? "Could not cancel this purchase. Please try again.");
    } catch {
      setError("Could not cancel this purchase. Please try again.");
    } finally {
      setPending(false);
    }
  }

  return (
    <li className="flex flex-wrap items-center justify-between gap-3 rounded-[10px] border border-border px-4 py-3">
      <div>
        <p className="text-sm font-medium text-foreground">
          {countText}
          {priceText ? ` — ${priceText}` : ""}
        </p>
        <p className="mt-0.5 flex items-center gap-1.5 text-xs text-muted-foreground">
          {scheduled ? (
            <>
              <CalendarX className="size-3.5 shrink-0" aria-hidden />
              {`Cancels on ${endsText ?? "the end of this billing period"} — yours until then`}
            </>
          ) : (
            `Renews ${renewsText ?? "monthly"}`
          )}
        </p>
      </div>

      {scheduled || !canManage ? null : (
        <div className="flex flex-col items-end gap-1">
          <AlertDialog open={open} onOpenChange={setOpen}>
            <AlertDialogTrigger asChild>
              <Button
                type="button"
                variant="outline"
                size="sm"
                className={CANCEL_BUTTON_CLASS}
              >
                Cancel
              </Button>
            </AlertDialogTrigger>
            <AlertDialogContent className="rounded-[16px]">
              <AlertDialogHeader>
                <AlertDialogTitle>Cancel {countText}?</AlertDialogTitle>
                <AlertDialogDescription>
                  You keep {countText} until{" "}
                  {endsText ?? "the end of your current billing period"}, and
                  won&apos;t be charged for {pronoun} again. After that your
                  business limit drops by {quantity}. Nothing is deleted — any
                  businesses you already created keep working, you just
                  won&apos;t be able to add a new one while you&apos;re at the
                  limit.
                </AlertDialogDescription>
              </AlertDialogHeader>
              <AlertDialogFooter>
                <AlertDialogCancel
                  className="rounded-[10px]"
                  disabled={pending}
                >
                  {quantity === 1 ? "Keep it" : "Keep them"}
                </AlertDialogCancel>
                <AlertDialogAction
                  // variant, not a bg-* className — see cancel-plan-button.tsx.
                  variant="destructive"
                  disabled={pending}
                  onClick={(event) => {
                    event.preventDefault();
                    void cancel();
                  }}
                  className="rounded-[10px]"
                >
                  {pending ? (
                    <Loader2 className="size-4 animate-spin" aria-hidden />
                  ) : null}
                  Cancel {countText}
                </AlertDialogAction>
              </AlertDialogFooter>
            </AlertDialogContent>
          </AlertDialog>
          {error ? (
            <p role="alert" className="text-xs text-destructive">
              {error}
            </p>
          ) : null}
        </div>
      )}
    </li>
  );
}

type ExtraBusinessAddonProps = {
  /** See {@link BoosterAddonsProps.isSubscribed}. */
  isSubscribed: boolean;
  /** Unit price in USD major units from `addon_pricing`, or null if unknown. */
  unitAmount: number | null;
  /** Formatted unit price, e.g. "$25/mo". */
  unitPriceText: string;
  /** How many additional businesses the org already has. */
  currentCount: number;
  /** Active purchases, oldest first — each cancellable on its own. */
  subscriptions: ExtraBusinessSubscriptionItem[];
  /** False for viewers without `settings.manage` — hides the cancel controls. */
  canManage: boolean;
};

/**
 * "Buy Additional Business" section: pick a quantity, purchase in one
 * checkout. The quantity multiplies the monthly subscription (one ledger row
 * for the whole batch) — each renewal re-bills unit price × quantity.
 */
export function ExtraBusinessAddon({
  isSubscribed,
  unitAmount,
  unitPriceText,
  currentCount,
  subscriptions,
  canManage,
}: ExtraBusinessAddonProps) {
  const [quantity, setQuantity] = useState(1);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const totalText =
    unitAmount !== null
      ? `$${(unitAmount * quantity).toLocaleString()}/mo`
      : unitPriceText;

  async function startCheckout() {
    setPending(true);
    setError(null);
    try {
      const failure = await requestAddonCheckout({
        type: "extra_business",
        quantity,
      });
      if (failure === null) return;
      setError(failure);
    } catch {
      setError("Could not start checkout. Please try again.");
    }
    setPending(false);
  }

  return (
    <div className="flex flex-col gap-4">
      {!isSubscribed ? <RequiresPaidPlanNote /> : null}

      {currentCount > 0 ? (
        <p className="text-sm text-muted-foreground">
          You currently have{" "}
          <span className="font-medium text-foreground">
            {currentCount} additional business{currentCount === 1 ? "" : "es"}
          </span>{" "}
          on your account.
        </p>
      ) : null}

      {/*
        One row per purchase, not one aggregate: each is its own subscription
        with its own renewal date, and cancelling acts on a single one.
      */}
      {subscriptions.length > 0 ? (
        <ul className="flex flex-col gap-2">
          {subscriptions.map((subscription) => (
            <ExtraBusinessSubscriptionRow
              key={subscription.id}
              subscription={subscription}
              canManage={canManage}
            />
          ))}
        </ul>
      ) : null}

      <div className="flex flex-wrap items-end gap-3">
        <div className="grid gap-2">
          <span className="text-sm font-medium text-foreground">Quantity</span>
          <Select
            value={String(quantity)}
            onValueChange={(value) => setQuantity(Number(value))}
            disabled={pending || !isSubscribed}
          >
            <SelectTrigger className="h-12 w-28 rounded-xl text-base">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {Array.from({ length: EXTRA_BUSINESS_MAX_QTY }, (_, i) => i + 1).map(
                (n) => (
                  <SelectItem key={n} value={String(n)}>
                    {n}
                  </SelectItem>
                ),
              )}
            </SelectContent>
          </Select>
        </div>
        <Button
          type="button"
          variant="outline"
          disabled={pending || !isSubscribed}
          onClick={startCheckout}
          className={BOOSTER_TILE_CLASS}
        >
          {pending ? (
            <Loader2 className="size-6 shrink-0 animate-spin" aria-hidden />
          ) : (
            <Building2 className="size-6 shrink-0" aria-hidden />
          )}
          {/*
            Plain wording on purpose — the add-on's catalog label ("+1
            Business") already carries a count, so pairing it with the
            quantity read as "2 × +1 Business".
          */}
          <span className="flex flex-col gap-0.5">
            <span className="text-base font-semibold leading-tight">
              {`Buy ${quantity} business${quantity === 1 ? "" : "es"}`}
            </span>
            <span className="text-sm font-normal opacity-80">{totalText}</span>
          </span>
        </Button>
      </div>
      <p className="text-xs text-muted-foreground">
        {unitPriceText !== "—" ? `${unitPriceText} each. ` : ""}
        Each additional business raises your account&apos;s business limit by
        one.
      </p>

      {error ? <p className="text-sm text-destructive">{error}</p> : null}
    </div>
  );
}

type OnboardingAddonProps = {
  /** See {@link BoosterAddonsProps.isSubscribed}. */
  isSubscribed: boolean;
  /** Display label from the DB, e.g. "Onboarding". */
  label: string;
  /** Formatted one-time price, e.g. "$149", or null if unavailable. */
  price: string | null;
  /** Whether the org already purchased the one-time setup. */
  purchased: boolean;
};

/** One-time setup (onboarding) purchase section. */
export function OnboardingAddon({
  isSubscribed,
  label,
  price,
  purchased,
}: OnboardingAddonProps) {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function startCheckout() {
    setPending(true);
    setError(null);
    try {
      const failure = await requestAddonCheckout({ type: "onboarding" });
      if (failure === null) return;
      setError(failure);
    } catch {
      setError("Could not start checkout. Please try again.");
    }
    setPending(false);
  }

  if (purchased) {
    return (
      <span className="inline-flex w-fit items-center gap-2 rounded-[10px] border border-border bg-surface-hover/60 px-3 py-2 text-sm font-medium text-foreground">
        <GraduationCap className="size-4 text-[var(--accent)]" aria-hidden />
        Purchased — our team will reach out to schedule your setup.
      </span>
    );
  }

  return (
    <div className="flex flex-col gap-4">
      {!isSubscribed ? <RequiresPaidPlanNote /> : null}

      <div className="flex flex-wrap items-center gap-4">
        <Button
          type="button"
          variant="outline"
          disabled={pending || !isSubscribed}
          onClick={startCheckout}
          className={BOOSTER_TILE_CLASS}
        >
          {pending ? (
            <Loader2 className="size-6 shrink-0 animate-spin" aria-hidden />
          ) : (
            <GraduationCap className="size-6 shrink-0" aria-hidden />
          )}
          <span className="flex flex-col gap-0.5">
            <span className="text-base font-semibold leading-tight">
              {label}
            </span>
            {price ? (
              <span className="text-sm font-normal opacity-80">{price}</span>
            ) : null}
          </span>
        </Button>
        <span className="text-sm text-muted-foreground">
          One-time. Guided setup of your AI agent by our team.
        </span>
      </div>

      {error ? <p className="text-sm text-destructive">{error}</p> : null}
    </div>
  );
}
