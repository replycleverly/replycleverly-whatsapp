"use client";

import { useEffect, useState, useTransition } from "react";
import { Check, ChevronDown } from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { getMyAgentStatus, setMyAvailability } from "@/lib/live-agents/actions";
import type { AgentAvailability as Availability } from "@/lib/live-agents/types";
import { useSelectedTeam } from "@/hooks/use-selected-team";
import { cn } from "@/lib/utils";

type AgentStatus = { isAgent: boolean; availability: Availability };

/**
 * The three states an agent can declare, in the order they are offered.
 *
 * Only AVAILABLE is routable — AWAY and OFFLINE are equally invisible to
 * assignment. They differ in what they tell the rest of the team, which is why
 * each carries a hint: without one, two non-routable options a click apart are
 * a coin toss.
 */
const OPTIONS: ReadonlyArray<{
  value: Availability;
  label: string;
  hint: string;
  dot: string;
}> = [
  {
    value: "AVAILABLE",
    label: "Available",
    hint: "Taking new chats",
    dot: "bg-green-500",
  },
  {
    value: "AWAY",
    label: "Away",
    hint: "On a break — back shortly",
    dot: "bg-amber-500",
  },
  {
    value: "OFFLINE",
    label: "Offline",
    hint: "Away from the workspace",
    dot: "bg-muted-foreground",
  },
];

function optionFor(value: Availability) {
  return OPTIONS.find((option) => option.value === value) ?? OPTIONS[1];
}

/**
 * Shared availability state: fetches the agent's presence for the selected
 * business and exposes an optimistic setter. Used both by the standalone
 * header control and by the profile-menu variant (small screens), so it
 * fetches once per mounted consumer — only one is ever mounted at a time.
 */
function useAgentAvailability() {
  const { selectedTeamId } = useSelectedTeam();
  const [isPending, startTransition] = useTransition();
  const [status, setStatus] = useState<AgentStatus | null>(null);

  useEffect(() => {
    let cancelled = false;
    void getMyAgentStatus(selectedTeamId ?? null).then((result) => {
      if (!cancelled) {
        setStatus(result);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [selectedTeamId]);

  function applyAvailability(next: Availability) {
    if (!status || next === status.availability || isPending) {
      return;
    }
    const previous = status;
    setStatus({ ...status, availability: next });
    startTransition(async () => {
      const result = await setMyAvailability(next);
      if (result.error) {
        setStatus(previous);
        toast.error(result.error);
      }
    });
  }

  return { status, applyAvailability, isPending };
}

/**
 * Header availability control. Rendered only when the signed-in user is a
 * live agent for the selected business (ORG-level agents serve every one).
 * Sets the GLOBAL presence value the chat worker routes on.
 */
export function AgentAvailability() {
  const { status, applyAvailability, isPending } = useAgentAvailability();

  if (!status?.isAgent) {
    return null;
  }

  const current = optionFor(status.availability);

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          type="button"
          variant="outline"
          className="h-9 gap-2 rounded-[10px] border-border px-3 text-sm font-medium md:h-10"
          aria-label={`Availability: ${current.label}`}
          disabled={isPending}
        >
          <span
            className={cn("size-2 shrink-0 rounded-full", current.dot)}
            aria-hidden
          />
          {current.label}
          <ChevronDown className="size-4 text-muted-foreground" aria-hidden />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="end"
        className="w-60 rounded-[12px] border-border"
      >
        {OPTIONS.map((option) => (
          <DropdownMenuItem
            key={option.value}
            onSelect={() => applyAvailability(option.value)}
            className="cursor-pointer items-start gap-2"
          >
            <span
              className={cn("mt-1.5 size-2 shrink-0 rounded-full", option.dot)}
              aria-hidden
            />
            <span className="flex flex-col">
              <span>{option.label}</span>
              <span className="text-xs text-muted-foreground">
                {option.hint}
              </span>
            </span>
            {status.availability === option.value ? (
              <Check className="ml-auto mt-1 size-4 shrink-0" aria-hidden />
            ) : null}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/**
 * Availability control rendered as plain menu items, for embedding inside the
 * profile-avatar dropdown on small screens. Returns null (no label/items)
 * when the user is not a live agent.
 */
export function AgentAvailabilityMenuItems() {
  const { status, applyAvailability, isPending } = useAgentAvailability();

  if (!status?.isAgent) {
    return null;
  }

  return (
    <>
      <DropdownMenuLabel className="text-xs font-normal text-muted-foreground">
        Availability
      </DropdownMenuLabel>
      {OPTIONS.map((option) => (
        <DropdownMenuItem
          key={option.value}
          onSelect={(event) => {
            event.preventDefault();
            applyAvailability(option.value);
          }}
          disabled={isPending}
          className="cursor-pointer items-start gap-2 rounded-[8px]"
        >
          <span
            className={cn("mt-1.5 size-2 shrink-0 rounded-full", option.dot)}
            aria-hidden
          />
          <span className="flex flex-col">
            <span>{option.label}</span>
            <span className="text-xs text-muted-foreground">{option.hint}</span>
          </span>
          {status.availability === option.value ? (
            <Check className="ml-auto mt-1 size-4 shrink-0" aria-hidden />
          ) : null}
        </DropdownMenuItem>
      ))}
      <DropdownMenuSeparator className="bg-border" />
    </>
  );
}
