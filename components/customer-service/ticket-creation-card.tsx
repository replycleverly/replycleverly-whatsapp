"use client";

import { useEffect, useState, useTransition } from "react";
import { toast } from "sonner";

import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import {
  getTicketCreationStateAction,
  setTicketsEnabledAction,
} from "@/lib/tickets/actions";
import { TICKETS_PLATFORM_DISABLED_REASON } from "@/lib/tickets/eligibility-copy";

type State = {
  isTicketsEnabled: boolean;
  platformEnabled: boolean;
  canManage: boolean;
};

/**
 * "Create tickets" on/off for the selected business. Saves the moment it is
 * flipped, independent of the wizard's Save button — it is the same column and
 * server action as the switch on the Tickets page, not wizard config.
 */
export function TicketCreationCard({ teamId }: { teamId: string | null }) {
  const [state, setState] = useState<State | null>(null);
  const [isPending, startTransition] = useTransition();

  useEffect(() => {
    let cancelled = false;
    setState(null);
    if (!teamId) return;
    void getTicketCreationStateAction().then((result) => {
      if (!cancelled && !("error" in result)) setState(result);
    });
    return () => {
      cancelled = true;
    };
  }, [teamId]);

  // No tickets.view (or no team): nothing to show, and nothing to leak.
  if (!state) return null;

  const blockedReason = !state.canManage
    ? "You do not have permission to manage tickets."
    : !state.platformEnabled && !state.isTicketsEnabled
      ? TICKETS_PLATFORM_DISABLED_REASON
      : null;

  const toggle = (enabled: boolean) =>
    startTransition(async () => {
      const result = await setTicketsEnabledAction(enabled);
      if ("error" in result) {
        toast.error(result.error);
        return;
      }
      setState((prev) => (prev ? { ...prev, isTicketsEnabled: enabled } : prev));
      toast.success(
        enabled ? "Ticket creation is on." : "Ticket creation is off.",
      );
    });

  return (
    <div className="biz-card" style={{ marginBottom: "14px" }}>
      <div className="biz-card-heading">
        <div>
          <div className="biz-card-title">Ticket creation</div>
          <div className="biz-card-sub">
            When off, no new tickets are opened for this business — not by
            your agents and not by the AI. Chats the AI would have ticketed stay
            in the Unassigned inbox for a person to pick up. Existing tickets are
            unaffected. This applies immediately; it does not wait for Save.
          </div>
        </div>
      </div>
      <TooltipProvider>
        <div className="flex items-center gap-2" style={{ marginTop: "14px" }}>
          <Tooltip>
            <TooltipTrigger asChild>
              <span tabIndex={blockedReason ? 0 : undefined}>
                <Switch
                  id="cs-tickets-enabled"
                  checked={state.isTicketsEnabled}
                  disabled={Boolean(blockedReason) || isPending}
                  onCheckedChange={toggle}
                />
              </span>
            </TooltipTrigger>
            {blockedReason && (
              <TooltipContent className="max-w-xs">
                {blockedReason}
              </TooltipContent>
            )}
          </Tooltip>
          <Label htmlFor="cs-tickets-enabled" className="text-sm">
            Create tickets
          </Label>
        </div>
      </TooltipProvider>
    </div>
  );
}
