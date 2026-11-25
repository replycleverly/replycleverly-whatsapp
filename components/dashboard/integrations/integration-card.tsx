"use client";

import { useState } from "react";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  UpgradeBadge,
  UpgradeNote,
} from "@/components/dashboard/integrations/plan-lock";
import { ChannelConnectDialog } from "@/components/dashboard/integrations/channel-connect-dialog";
import { type ChatChannelSpec } from "@/lib/channels/catalog";
import type { ChannelConnectionStatus } from "@/lib/integrations/queries";

import { IntegrationStatusBadge, StatusLight } from "./integration-card-status";

export type IntegrationState =
  | "connected"
  | "in-progress"
  | "not-connected"
  | "unavailable"
  | "coming-soon";

export type IntegrationItem = {
  name: string;
  description: string;
  state: IntegrationState;
  /** Plan gate, resolved server-side from the card's plan_permission_key. */
  locked: boolean;
  /** Title-cased lowest plan that unlocks the card, "" when unlocked. */
  minPlanLabel: string;
  /**
   * channel_connections.channel key for chat channels — makes the card's
   * Configure/Manage button open the real connect dialog (credentials → Vault).
   */
  channelKey?: string;
  /**
   * Connect-dialog spec from the integration_providers catalog. Absent means
   * the catalog row carries no usable connect_spec — the dialog stays shut
   * rather than falling back to hardcoded fields.
   */
  connectSpec?: ChatChannelSpec;
};

export function IntegrationCard({
  item,
  connection = null,
}: {
  item: IntegrationItem;
  /** Live connection for this card's channel, when one exists. */
  connection?: ChannelConnectionStatus | null;
}) {
  const [dialogOpen, setDialogOpen] = useState(false);

  const channelSpec = item.connectSpec ?? null;

  const lock = { locked: item.locked, minPlanLabel: item.minPlanLabel };
  const comingSoon = item.state === "coming-soon";
  const noApiYet = item.state === "unavailable";
  // A card is active only when its provider is `available` and the plan gate
  // is unlocked. Locked plans, "coming soon", and "no official API yet" cards
  // all stay disabled. Chat channels open the real connect dialog; other
  // providers keep the placeholder dialog until their wiring lands.
  const disabled = lock.locked || comingSoon || noApiYet;
  const isManage = item.state === "connected" && !lock.locked;
  const inProgress = item.state === "in-progress" && !lock.locked;
  // The provider revoked/expired the OAuth grant — the row still looks
  // connected but its stored token no longer works, so say so and ask for a
  // reconnect rather than letting the channel go quiet.
  const authError = lock.locked ? null : (connection?.authError ?? null);

  return (
    <div className="relative flex flex-col gap-3 rounded-[14px] border border-border bg-card p-4">
      <StatusLight state={authError ? "error" : item.state} />
      <div className="flex items-start justify-between gap-3 pr-4">
        <div className="min-w-0">
          <p className="text-sm font-semibold text-foreground">{item.name}</p>
          <p className="mt-1 text-xs text-muted-foreground">
            {item.description}
          </p>
        </div>
        {lock.locked ? (
          <UpgradeBadge />
        ) : (
          <IntegrationStatusBadge state={item.state} />
        )}
      </div>
      {authError ? (
        <p className="rounded-[10px] border border-destructive/30 bg-destructive/5 px-2.5 py-2 text-xs text-destructive">
          Access expired — this account needs to be reconnected before messages
          can be sent or received.
        </p>
      ) : comingSoon ? (
        <p className="rounded-[10px] border border-[var(--warning-border)] bg-[var(--warning-soft)] px-2.5 py-2 text-xs text-[var(--warning)]">
          Coming soon — this integration isn&apos;t available to connect yet.
        </p>
      ) : null}
      <div className="mt-auto flex flex-col gap-2">
        <Button
          variant="outline"
          size="sm"
          disabled={disabled}
          className="w-full rounded-[10px] border-border"
          onClick={() => setDialogOpen(true)}
        >
          {authError
            ? "Reconnect"
            : isManage
              ? "Manage"
              : inProgress
                ? "Continue setup"
                : "Configure"}
        </Button>
        {lock.locked ? <UpgradeNote minPlanLabel={lock.minPlanLabel} /> : null}
      </div>

      {channelSpec ? (
        <ChannelConnectDialog
          spec={channelSpec}
          connection={connection}
          open={dialogOpen}
          onOpenChange={setDialogOpen}
        />
      ) : (
        <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
          <DialogContent>
            <DialogHeader>
              <DialogTitle>Connect {item.name}</DialogTitle>
              <DialogDescription>
                {item.name} integration setup will be available here. Your team
                can connect it via API.
              </DialogDescription>
            </DialogHeader>
            <DialogFooter>
              <Button
                variant="outline"
                size="sm"
                className="rounded-[10px]"
                onClick={() => setDialogOpen(false)}
              >
                Close
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      )}
    </div>
  );
}
