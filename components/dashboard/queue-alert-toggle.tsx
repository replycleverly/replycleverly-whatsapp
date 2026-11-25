"use client";

import { Volume2, VolumeX } from "lucide-react";

import { Button } from "@/components/ui/button";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { useQueueAlert } from "@/components/dashboard/queue-alert-provider";
import { cn } from "@/lib/utils";

/**
 * Mute/unmute the sound that plays while a customer is waiting for an agent.
 * Unmuting also plays the sound once, which doubles as the browser's
 * user-gesture unlock — so the next real alert is audible.
 *
 * The business-wide switch (Settings → Live Agents) outranks this one: when the
 * alert is off for the whole business there is nothing for a single agent to
 * unmute, so the button is disabled and says why on hover rather than
 * pretending to work.
 */
export function QueueAlertToggle() {
  const queueAlert = useQueueAlert();
  if (!queueAlert) return null;

  const { muted, setMuted, preview, soundEnabled } = queueAlert;

  const label = !soundEnabled
    ? "Waiting-customer sound is off for this business"
    : muted
      ? "Waiting-customer sound is off — turn it on"
      : "Waiting-customer sound is on — turn it off";

  return (
    // Own provider: this control sits outside the header's TooltipProvider.
    <TooltipProvider delayDuration={300}>
      <Tooltip>
        {/* A disabled button emits no pointer events; the wrapper is what the
          agent can hover to find out why it is off. */}
        <TooltipTrigger asChild>
          <span className="inline-flex" tabIndex={soundEnabled ? -1 : 0}>
            <Button
              type="button"
              variant="ghost"
              size="icon"
              disabled={!soundEnabled}
              onClick={() => {
                setMuted(!muted);
                if (muted) preview();
              }}
              className={cn(
                "size-9 shrink-0 rounded-[10px] hover:bg-surface-hover hover:text-foreground md:size-10",
                muted || !soundEnabled
                  ? "text-muted-foreground"
                  : "text-[var(--accent)]",
              )}
              aria-label={label}
            >
              {muted || !soundEnabled ? (
                <VolumeX className="size-5" aria-hidden />
              ) : (
                <Volume2 className="size-5" aria-hidden />
              )}
            </Button>
          </span>
        </TooltipTrigger>
        <TooltipContent>
          {soundEnabled
            ? label
            : "The alert sound is switched off for this business in Settings → Live Agents."}
        </TooltipContent>
      </Tooltip>
    </TooltipProvider>
  );
}
