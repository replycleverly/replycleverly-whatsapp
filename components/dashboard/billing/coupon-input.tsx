"use client";

import { useEffect, useRef, useState } from "react";
import { Loader2, TicketPercent, X } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

/** The purchase a coupon is being previewed against (mirrors the checkout APIs). */
export type CouponPurchase =
  | { type: "plan"; plan: string; interval: string }
  | { type: "credits"; pack: string }
  | { type: "extra_business" }
  | { type: "onboarding" }
  | { type: "whitelabel" };

type CouponInputProps = {
  /**
   * What the coupon will be applied to. When set, a successful validation
   * shows the exact first-payment discount; when null (e.g. the add-ons
   * section, where the target is whichever button gets clicked), only the
   * code itself is validated and scope is checked at checkout.
   */
  purchase?: CouponPurchase | null;
  /** Called with the validated code (uppercased) on apply, null on remove. */
  onApplied: (code: string | null) => void;
  disabled?: boolean;
  /** A code to validate and apply as soon as the field mounts (e.g. one the marketing site carried over). */
  initialCode?: string | null;
};

/**
 * Coupon code field for checkout flows. Validates via
 * `/api/billing/coupon/validate` and previews the discount before the
 * customer commits. Coupons discount the FIRST payment only — renewals bill
 * the full price — which the success message states explicitly.
 */
export function CouponInput({
  purchase,
  onApplied,
  disabled,
  initialCode,
}: CouponInputProps) {
  const [code, setCode] = useState(initialCode ?? "");
  const [applied, setApplied] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [checking, setChecking] = useState(false);

  async function apply(override?: string) {
    const trimmed = (override ?? code).trim();
    if (!trimmed || checking) return;
    setChecking(true);
    setError(null);
    try {
      const response = await fetch("/api/billing/coupon/validate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ code: trimmed, purchase: purchase ?? undefined }),
      });
      const data = (await response.json()) as {
        valid?: boolean;
        code?: string;
        discountLabel?: string;
        discount?: string;
        chargeAfter?: string;
        error?: string;
      };
      if (data.valid && data.code) {
        setApplied(data.code);
        setMessage(
          data.discount
            ? `${data.code} applied (${data.discountLabel}) — you pay $${data.chargeAfter} on your first payment. Renewals bill the full price.`
            : `${data.code} applied (${data.discountLabel}) — the discount is taken off your first payment if the coupon covers it.`,
        );
        onApplied(data.code);
        return;
      }
      setError(data.error ?? "This coupon code isn't valid.");
    } catch {
      setError("Could not check the coupon. Please try again.");
    } finally {
      setChecking(false);
    }
  }

  // Re-checks a carried-over code against this org and plan, exactly as if the
  // customer had typed it; an invalid one just shows its reason.
  const prefilled = useRef(false);
  useEffect(() => {
    if (prefilled.current || !initialCode?.trim()) return;
    prefilled.current = true;
    void apply(initialCode);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function remove() {
    setApplied(null);
    setMessage(null);
    setError(null);
    setCode("");
    onApplied(null);
  }

  if (applied) {
    return (
      <div className="flex items-start gap-2 rounded-[10px] border border-emerald-300 bg-emerald-50 px-3 py-2 text-sm text-emerald-800 dark:border-emerald-900 dark:bg-emerald-950 dark:text-emerald-300">
        <TicketPercent className="mt-0.5 size-4 shrink-0" aria-hidden />
        <span className="flex-1">{message}</span>
        <button
          type="button"
          onClick={remove}
          disabled={disabled}
          aria-label="Remove coupon"
          className="rounded p-0.5 transition hover:bg-emerald-100 dark:hover:bg-emerald-900"
        >
          <X className="size-4" aria-hidden />
        </button>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex items-center gap-2">
        <Input
          value={code}
          onChange={(e) => {
            setCode(e.target.value.toUpperCase());
            setError(null);
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              void apply();
            }
          }}
          placeholder="Coupon code"
          disabled={disabled || checking}
          className="h-9 max-w-48 rounded-[10px] font-mono uppercase"
          aria-label="Coupon code"
        />
        <Button
          type="button"
          variant="outline"
          disabled={disabled || checking || !code.trim()}
          onClick={() => void apply()}
          className="h-9 rounded-[10px]"
        >
          {checking ? (
            <Loader2 className="size-4 animate-spin" aria-hidden />
          ) : (
            <TicketPercent className="size-4" aria-hidden />
          )}
          Apply
        </Button>
      </div>
      {error ? <p className="text-sm text-destructive">{error}</p> : null}
    </div>
  );
}
