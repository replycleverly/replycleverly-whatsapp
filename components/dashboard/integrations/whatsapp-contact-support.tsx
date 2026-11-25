"use client";

import { useEffect, useState, useTransition } from "react";
import { CheckCircle2 } from "lucide-react";
import { toast } from "sonner";

import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import {
  getWhatsAppOnboardingRequestStatusAction,
  requestWhatsAppOnboardingAction,
} from "@/lib/channels/whatsapp/onboarding-request";

/**
 * WhatsApp is set up by our team, not by the customer. Unconnected: one button
 * asks for it (staff are emailed). Connected: a read-only confirmation. There
 * is nothing to paste and nothing to copy — and no provider is named.
 */
export function WhatsAppContactSupport({
  teamId,
  connected,
  displayName,
}: {
  teamId: string;
  connected: boolean;
  displayName: string | null;
}) {
  const [requested, setRequested] = useState(false);
  const [isPending, startTransition] = useTransition();

  useEffect(() => {
    if (connected) return;
    let cancelled = false;
    void getWhatsAppOnboardingRequestStatusAction(teamId).then((result) => {
      if (!cancelled && result.ok) setRequested(result.pending);
    });
    return () => {
      cancelled = true;
    };
  }, [teamId, connected]);

  function handleRequest() {
    startTransition(async () => {
      const result = await requestWhatsAppOnboardingAction(teamId);
      if (!result.ok) {
        toast.error(result.error);
        return;
      }
      setRequested(true);
      toast.success(
        result.alreadyRequested
          ? "You've already asked — our team will be in touch."
          : "Request sent. Our team will contact you to set up WhatsApp.",
      );
    });
  }

  if (connected) {
    return (
      <Alert>
        <CheckCircle2 className="size-4" />
        <AlertTitle>WhatsApp is connected</AlertTitle>
        <AlertDescription>
          {displayName ? `${displayName} is ` : "Your number is "}
          set up for this business. To change or disconnect it, contact our
          support team.
        </AlertDescription>
      </Alert>
    );
  }

  return (
    <div className="space-y-4">
      <p className="text-sm text-muted-foreground">
        Our team sets up WhatsApp for you — there is nothing to configure on
        your side. Send a request and we will contact you to get your number
        connected.
      </p>
      {requested ? (
        <Alert>
          <CheckCircle2 className="size-4" />
          <AlertTitle>Request received</AlertTitle>
          <AlertDescription>
            Our team has been notified and will be in touch shortly.
          </AlertDescription>
        </Alert>
      ) : (
        <Button
          onClick={handleRequest}
          disabled={isPending}
          className="rounded-[10px]"
        >
          {isPending ? "Sending…" : "Request WhatsApp setup"}
        </Button>
      )}
    </div>
  );
}
