"use client";

import { useState } from "react";
import { CreditCard, Loader2 } from "lucide-react";

import { Button } from "@/components/ui/button";

/**
 * "Update card" — opens a SkipCash hosted payment that tokenizes the new
 * card. Mid-dunning, the charge is the outstanding renewal; otherwise a small
 * card-verification charge (the API decides — see /api/billing/update-card).
 */
export function UpdateCardButton({ hasCard }: { hasCard: boolean }) {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function start() {
    setPending(true);
    setError(null);
    try {
      const response = await fetch("/api/billing/update-card", {
        method: "POST",
      });
      const data = (await response.json()) as { url?: string; error?: string };
      if (data.url) {
        // Keep the spinner while the payment host's page loads.
        window.location.assign(data.url);
        return;
      }
      setError(data.error ?? "Could not start the card update. Please try again.");
    } catch {
      setError("Could not start the card update. Please try again.");
    }
    setPending(false);
  }

  return (
    <div className="flex flex-col items-end gap-1">
      <Button
        type="button"
        variant="outline"
        size="sm"
        disabled={pending}
        className="rounded-[10px]"
        onClick={() => void start()}
      >
        {pending ? (
          <Loader2 className="size-4 animate-spin" aria-hidden />
        ) : (
          <CreditCard className="size-4" aria-hidden />
        )}
        {hasCard ? "Update card" : "Add card"}
      </Button>
      {error ? (
        <p role="alert" className="text-xs text-destructive">
          {error}
        </p>
      ) : null}
    </div>
  );
}
