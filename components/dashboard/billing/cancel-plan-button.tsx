"use client";

import { useState } from "react";
import { CalendarX, Loader2 } from "lucide-react";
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

/** `ends_at` is a DATE column — render it as UTC so it doesn't shift a day. */
function formatAccessUntil(isoDate: string | null): string | null {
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

type CancelPlanButtonProps = {
  /** Current plan name, for the confirmation copy (e.g. "Growth"). */
  planName: string;
  /** True when `cancel_at_period_end` is already set on the active plan row. */
  cancelScheduled: boolean;
  /** The active period's `ends_at` (YYYY-MM-DD) — access runs through this date. */
  accessUntil: string | null;
};

/**
 * "Cancel plan" for the Billing page's Current plan card. Always cancels at
 * the period end (`mode: "at_period_end"`) — the org keeps everything it paid
 * for and the billing cron expires the row instead of charging it when
 * `next_charge_at` arrives. The API's `immediate` mode is deliberately not
 * exposed here: no self-serve flow should drop a paid org to Free mid-period.
 *
 * Once scheduled, this renders a notice instead of the button — there is no
 * self-serve resume yet (the API only cancels), so re-subscribing goes
 * through the Plans card below.
 */
export function CancelPlanButton({
  planName,
  cancelScheduled,
  accessUntil,
}: CancelPlanButtonProps) {
  const [scheduled, setScheduled] = useState(cancelScheduled);
  const [until, setUntil] = useState(accessUntil);
  const [open, setOpen] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const untilText = formatAccessUntil(until);

  async function cancelPlan() {
    setPending(true);
    setError(null);
    try {
      const response = await fetch("/api/billing/subscription/cancel", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ mode: "at_period_end" }),
      });
      const data = (await response.json()) as {
        cancelled?: string;
        accessUntil?: string | null;
        error?: string;
      };
      if (data.cancelled === "at_period_end") {
        const nextUntil = data.accessUntil ?? until;
        setUntil(nextUntil);
        setScheduled(true);
        setOpen(false);
        // Nothing else on the page changes until the renewal, so confirm the
        // dates explicitly rather than relying on a refresh to show it.
        toast.success("Your cancellation is scheduled", {
          description: `You keep the ${planName} plan and everything in it until ${
            formatAccessUntil(nextUntil) ?? "the end of this billing period"
          }. Nothing is charged after that.`,
          duration: 10000,
        });
        return;
      }
      setError(data.error ?? "Could not cancel the plan. Please try again.");
    } catch {
      setError("Could not cancel the plan. Please try again.");
    } finally {
      setPending(false);
    }
  }

  if (scheduled) {
    // Built as a string, not JSX text: JSX trims per line, which silently ate
    // the space after {planName} when this sentence wrapped.
    const notice = [
      `Your plan is scheduled to cancel`,
      untilText ? ` on ${untilText}` : ` at the end of this billing period`,
      `. You keep ${planName} and all its features until then, and won't be`,
      ` charged again. After that the account reverts to the Free plan — no`,
      ` data is deleted. To stay on a paid plan, pick one under Plans below.`,
    ].join("");

    return (
      <div className="flex items-start gap-2.5 rounded-[10px] border border-dashed border-border bg-surface-hover/40 px-4 py-3">
        <CalendarX
          className="mt-0.5 size-4 shrink-0 text-muted-foreground"
          aria-hidden
        />
        <p className="text-sm text-muted-foreground">{notice}</p>
      </div>
    );
  }

  return (
    <div className="flex flex-wrap items-center justify-between gap-3">
      <p className="text-sm text-muted-foreground">
        Cancel anytime — you keep your plan until the end of the billing
        period.
      </p>
      <div className="flex flex-col items-end gap-1">
        <AlertDialog open={open} onOpenChange={setOpen}>
          <AlertDialogTrigger asChild>
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="rounded-[10px] text-destructive hover:text-destructive"
            >
              Cancel plan
            </Button>
          </AlertDialogTrigger>
          <AlertDialogContent className="rounded-[16px]">
            <AlertDialogHeader>
              <AlertDialogTitle>Cancel your {planName} plan?</AlertDialogTitle>
              <AlertDialogDescription>
                You&apos;ll keep {planName} and all its features until{" "}
                {untilText ?? "the end of your current billing period"}, and
                you won&apos;t be charged again. After that your account
                reverts to the Free plan. No data is deleted — your contacts
                and conversation history stay put.
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel className="rounded-[10px]" disabled={pending}>
                Keep my plan
              </AlertDialogCancel>
              <AlertDialogAction
                // `variant`, not a bg-* className: AlertDialogAction renders
                // its Button with asChild, which concatenates classNames
                // without tailwind-merge — a hand-rolled bg-destructive just
                // ties with the default variant's bg-primary and loses.
                variant="destructive"
                disabled={pending}
                // Keep the dialog open while the request is in flight —
                // the default action closes it immediately on click.
                onClick={(event) => {
                  event.preventDefault();
                  void cancelPlan();
                }}
                className="rounded-[10px]"
              >
                {pending ? (
                  <Loader2 className="size-4 animate-spin" aria-hidden />
                ) : null}
                Cancel plan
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
    </div>
  );
}
