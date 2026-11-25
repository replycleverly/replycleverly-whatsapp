import { Badge } from "@/components/ui/badge";

import type { IntegrationState } from "./integration-card";

export function IntegrationStatusBadge({ state }: { state: IntegrationState }) {
  if (state === "connected") {
    return (
      <Badge className="shrink-0 whitespace-nowrap rounded-[8px] border-transparent bg-[var(--accent-soft)] font-medium text-[var(--accent)] hover:bg-[var(--accent-soft)]">
        Connected
      </Badge>
    );
  }
  if (state === "in-progress") {
    // Amber like "coming soon": not a fault, just unfinished.
    return (
      <Badge
        variant="outline"
        className="shrink-0 whitespace-nowrap rounded-[8px] border-[var(--warning-border)] bg-[var(--warning-soft)] font-medium text-[var(--warning)]"
      >
        Setup in progress
      </Badge>
    );
  }
  if (state === "unavailable") {
    return (
      <Badge
        variant="outline"
        className="shrink-0 whitespace-nowrap rounded-[8px] border-border bg-surface-hover font-medium text-muted-foreground"
      >
        No official API yet
      </Badge>
    );
  }
  if (state === "coming-soon") {
    // Amber, not the neutral grey the other inactive states use — "coming
    // soon" is a product promise, not a connection status, and needs to read
    // differently from "Not connected" sitting next to it on the same grid.
    return (
      <Badge
        variant="outline"
        className="shrink-0 whitespace-nowrap rounded-[8px] border-[var(--warning-border)] bg-[var(--warning-soft)] font-medium text-[var(--warning)]"
      >
        Coming soon
      </Badge>
    );
  }
  return (
    <Badge
      variant="outline"
      className="shrink-0 whitespace-nowrap rounded-[8px] border-border bg-surface-hover font-medium text-muted-foreground"
    >
      Not connected
    </Badge>
  );
}

/**
 * Small status light shown at the top-right of every connector card:
 * green = connected, red = error/issue, amber = setup in progress, grey = not connected / unavailable.
 */
export function StatusLight({ state }: { state: IntegrationState | "error" }) {
  const color =
    state === "connected"
      ? "#22c55e"
      : state === "error"
        ? "#ef4444"
        : state === "in-progress"
          ? "#f59e0b"
          : "#cbd5e1";
  const label =
    state === "connected"
      ? "Connected"
      : state === "error"
        ? "Connection issue"
        : state === "in-progress"
          ? "Setup in progress"
          : state === "coming-soon"
          ? "Coming soon"
          : "Not connected";
  return (
    <span
      title={label}
      aria-label={label}
      className="absolute right-3 top-3 inline-block size-2.5 rounded-full"
      style={{
        background: color,
        boxShadow:
          state === "connected" ? "0 0 0 3px rgba(34,197,94,0.18)" : undefined,
      }}
    />
  );
}
