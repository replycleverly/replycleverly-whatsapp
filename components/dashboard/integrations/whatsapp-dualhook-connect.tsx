"use client";

import { useState } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { startWhatsAppDualhookOnboardingAction } from "@/lib/channels/dualhook/actions";
import type { ChannelConnectionStatus } from "@/lib/integrations/queries";

/**
 * One-click WhatsApp onboarding via Dualhook's co-branded Embedded Signup. The
 * button asks the server to mint an onboarding session, then redirects the
 * browser to Dualhook. The connection row is created later by the lifecycle
 * webhook (app/api/dualhook/webhook), so there is nothing to paste here and no
 * token ever reaches the browser. On return, the tenant lands back on the
 * integrations page (?whatsapp=connected).
 */
export function WhatsAppDualhookConnect({
  teamId,
  connection,
}: {
  teamId: string;
  connection: ChannelConnectionStatus | null;
}) {
  const [starting, setStarting] = useState(false);
  const isConnected = connection !== null;

  async function handleConnect() {
    setStarting(true);
    const result = await startWhatsAppDualhookOnboardingAction(teamId);
    if (!result.ok) {
      setStarting(false);
      toast.error(result.error);
      return;
    }
    // Full-page navigation to Dualhook's co-branded Embedded Signup.
    window.location.href = result.onboardingUrl;
  }

  return (
    <div className="grid gap-4 py-2">
      {isConnected ? (
        <div className="rounded-[10px] border border-border p-3 text-sm">
          <p className="font-medium">WhatsApp connected</p>
          <p className="text-muted-foreground">
            {connection?.displayName || connection?.externalId}
          </p>
        </div>
      ) : (
        <p className="text-sm text-muted-foreground">
          Connect WhatsApp in one step — log in with Facebook and pick your number.
          No app, tokens, or webhook setup to copy.
        </p>
      )}

      <Button
        onClick={handleConnect}
        disabled={starting}
        className="rounded-[10px]"
      >
        {starting
          ? "Opening WhatsApp…"
          : isConnected
            ? "Reconnect WhatsApp"
            : "Connect WhatsApp"}
      </Button>
    </div>
  );
}
