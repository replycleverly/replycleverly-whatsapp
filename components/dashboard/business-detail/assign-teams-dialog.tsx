"use client";

import { useEffect, useState, useTransition } from "react";
import { Loader2 } from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import {
  assignMemberTeams,
  fetchMemberAccess,
} from "@/lib/business/team-detail/actions";
import type { TeamMemberRow } from "@/lib/business/team-detail/types";

type AssignTeamsDialogProps = {
  teamId: string;
  member: TeamMemberRow | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Org teams to assign from. */
  teams: Array<{ id: string; name: string }>;
  /** Called after a successful save so the parent refetches. */
  onUpdated: () => void;
};

/**
 * Assign a TEAM-level member to teams and choose which of those teams they
 * take live chats for — membership and agent duty in one place.
 */
export function AssignTeamsDialog({
  teamId,
  member,
  open,
  onOpenChange,
  teams,
  onUpdated,
}: AssignTeamsDialogProps) {
  const [isPending, startTransition] = useTransition();
  const [isLoading, setIsLoading] = useState(false);
  const [memberTeamIds, setMemberTeamIds] = useState<Set<string>>(new Set());
  const [agentTeamIds, setAgentTeamIds] = useState<Set<string>>(new Set());

  useEffect(() => {
    if (!member || !open) {
      return;
    }

    setMemberTeamIds(new Set(member.teams.map((team) => team.id)));
    setAgentTeamIds(new Set());
    setIsLoading(true);

    let cancelled = false;
    void fetchMemberAccess(teamId, member.id).then((result) => {
      if (cancelled) return;
      if ("data" in result) {
        setMemberTeamIds(new Set(result.data.teamIds));
        setAgentTeamIds(new Set(result.data.agentTeamIds));
      } else {
        toast.error(result.error);
      }
      setIsLoading(false);
    });

    return () => {
      cancelled = true;
    };
  }, [member, open, teamId]);

  function toggleTeam(id: string, checked: boolean) {
    setMemberTeamIds((current) => {
      const next = new Set(current);
      if (checked) {
        next.add(id);
      } else {
        next.delete(id);
      }
      return next;
    });
    if (!checked) {
      // Leaving a team also ends agent duty there.
      setAgentTeamIds((current) => {
        const next = new Set(current);
        next.delete(id);
        return next;
      });
    }
  }

  function toggleAgentTeam(id: string, checked: boolean) {
    setAgentTeamIds((current) => {
      const next = new Set(current);
      if (checked) {
        next.add(id);
      } else {
        next.delete(id);
      }
      return next;
    });
  }

  function handleSubmit(event: React.SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!member) {
      return;
    }

    if (memberTeamIds.size === 0) {
      toast.error("Select at least one team.");
      return;
    }

    startTransition(async () => {
      const result = await assignMemberTeams(teamId, member.id, {
        teamIds: [...memberTeamIds],
        agentTeamIds: [...agentTeamIds],
      });

      if (result.error) {
        toast.error(result.error);
        return;
      }

      toast.success(result.success ?? "Team assignments updated.");
      onOpenChange(false);
      onUpdated();
    });
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="rounded-[20px] border-border sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="font-display text-foreground">
            Assign teams
          </DialogTitle>
          <DialogDescription className="text-muted-foreground">
            Choose which businesses{" "}
            <span className="font-medium text-foreground">
              {member?.displayName ?? member?.email}
            </span>{" "}
            belongs to, and where they work as a live agent.
          </DialogDescription>
        </DialogHeader>

        <form onSubmit={handleSubmit} className="space-y-4">
          {isLoading ? (
            <Skeleton className="h-32 w-full rounded-[12px]" />
          ) : (
            <div className="space-y-2">
              <Label>Teams</Label>
              <div className="max-h-64 space-y-1 overflow-y-auto rounded-[12px] border border-border p-2">
                {teams.length === 0 ? (
                  <p className="px-2 py-1 text-sm text-muted-foreground">
                    No teams available.
                  </p>
                ) : (
                  teams.map((team) => (
                    <div
                      key={team.id}
                      className="flex items-center justify-between gap-2 rounded-[8px] px-2 py-1.5 hover:bg-surface-hover"
                    >
                      <label className="flex flex-1 cursor-pointer items-center gap-2 text-sm text-foreground">
                        <Checkbox
                          checked={memberTeamIds.has(team.id)}
                          disabled={isPending}
                          onCheckedChange={(checked) =>
                            toggleTeam(team.id, checked === true)
                          }
                          aria-label={`Assign to ${team.name}`}
                        />
                        {team.name}
                      </label>
                      {memberTeamIds.has(team.id) ? (
                        <label className="flex cursor-pointer items-center gap-1.5 text-xs text-muted-foreground">
                          <Checkbox
                            checked={agentTeamIds.has(team.id)}
                            disabled={isPending}
                            onCheckedChange={(checked) =>
                              toggleAgentTeam(team.id, checked === true)
                            }
                            aria-label={`Live agent for ${team.name}`}
                          />
                          Live agent
                        </label>
                      ) : null}
                    </div>
                  ))
                )}
              </div>
              <p className="text-xs text-muted-foreground">
                The member can access every selected team; &quot;Live
                agent&quot; means they also take chats for that team.
              </p>
            </div>
          )}

          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => onOpenChange(false)}
              disabled={isPending}
              className="rounded-[10px] border-border"
            >
              Cancel
            </Button>
            <Button
              type="submit"
              disabled={isPending || isLoading}
              className="rounded-[10px] dashboard-btn-primary"
            >
              {isPending ? (
                <>
                  <Loader2 className="size-4 animate-spin" aria-hidden />
                  Saving…
                </>
              ) : (
                "Save changes"
              )}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
