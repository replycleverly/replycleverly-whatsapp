"use client";

import { useState } from "react";
import { CheckCircle2, CreditCard, Loader2, Sparkles } from "lucide-react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Separator } from "@/components/ui/separator";
import { businessDetailPath } from "@/lib/business/team-detail/constants";
import Link from "next/link";

type BrandingPaymentProps = {
  teamId: string | null;
};

export function BrandingPayment({ teamId }: BrandingPaymentProps) {
  const [status, setStatus] = useState<
    "idle" | "loading" | "success" | "error"
  >("idle");
  const [message, setMessage] = useState<string | null>(null);

  const returnHref = teamId
    ? businessDetailPath(teamId)
    : "/dashboard/settings/business";

  async function handleCheckout() {
    setStatus("loading");
    setMessage(null);

    try {
      const response = await fetch("/api/billing/branding-checkout", {
        method: "POST",
      });
      const data = (await response.json()) as {
        url?: string;
        error?: string;
      };

      if (data.url) {
        window.location.assign(data.url);
        return;
      }

      setStatus("error");
      setMessage(
        data.error ?? "Could not start checkout. Please try again.",
      );
    } catch {
      setStatus("error");
      setMessage("Could not start checkout. Please try again.");
    }
  }

  return (
    <Card className="dashboard-card">
      <CardHeader>
        <div className="flex items-center gap-2 text-foreground">
          <Sparkles className="size-5" aria-hidden />
          <CardTitle className="font-display text-lg font-bold">
            Branding add-on
          </CardTitle>
        </div>
        <CardDescription className="text-muted-foreground">
          Remove &quot;Powered by ReplyCleverly&quot; across every business in
          your organization.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {status === "error" && message ? (
          <Alert
            variant="destructive"
            className="rounded-[10px] border-destructive/30 bg-destructive/5"
          >
            <AlertTitle>Checkout unavailable</AlertTitle>
            <AlertDescription>{message}</AlertDescription>
          </Alert>
        ) : null}

        {status === "success" && message ? (
          <Alert className="rounded-[10px] border-border bg-surface-hover">
            <CheckCircle2 className="size-4 text-foreground" aria-hidden />
            <AlertTitle className="text-foreground">Request received</AlertTitle>
            <AlertDescription className="text-muted-foreground">
              {message}
            </AlertDescription>
          </Alert>
        ) : null}

        <ul className="space-y-2 text-sm text-muted-foreground">
          <li>Hides &quot;Powered by ReplyCleverly&quot; org-wide</li>
          <li>Included automatically on Scale and Enterprise plans</li>
        </ul>

        <Separator className="bg-muted" />

        <div className="flex items-baseline justify-between">
          <span className="text-sm text-muted-foreground">Whitelabel add-on</span>
          <span className="font-display text-2xl font-bold text-foreground">
            $25/mo
          </span>
        </div>

        <p className="text-sm text-muted-foreground">
          Applies to your whole organization, not just this business.
        </p>
      </CardContent>
      <CardFooter className="flex flex-col gap-3 sm:flex-row sm:justify-between">
        <Button
          type="button"
          onClick={handleCheckout}
          disabled={status === "loading" || status === "success"}
          className="h-11 w-full rounded-[10px] dashboard-btn-primary sm:w-auto"
        >
          {status === "loading" ? (
            <>
              <Loader2 className="size-4 animate-spin" aria-hidden />
              Processing…
            </>
          ) : (
            <>
              <CreditCard className="size-4" aria-hidden />
              Continue to payment
            </>
          )}
        </Button>
        <Button
          asChild
          variant="outline"
          className="h-11 w-full rounded-[10px] border-border sm:w-auto"
        >
          <Link href={returnHref}>
            {teamId ? "Back to business" : "Back to businesses"}
          </Link>
        </Button>
      </CardFooter>
    </Card>
  );
}
